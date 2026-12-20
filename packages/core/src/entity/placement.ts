import { stepArchetype } from '../archetype/graph';
import { holdPlacedTrait } from '../archetype/move';
import { getRow, placeRow } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { assertsEnabled } from '../build-flags';
import { returnLists } from '../command/batch';
import { addIdentifierPair, canClaimIdentifier } from '../identifier/ownership';
import type { IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { commitInitialState, selectMachineState } from '../machine/transitions';
import {
  commitRelationPair,
  createRelationTargetError,
  isLiveRelationTarget,
} from '../relation/pairs';
import { assertPairRecordParams, clearPairRecords, initPairRecord } from '../relation/records';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { holdTraitMembership } from '../trait/membership';
import { ensureTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { getEntityId } from './handle';
import type { Entity } from './types';

/**
 * Initialize table records in borrowed lists and sparse records in the reserved slot.
 * No masks, rows, keys or reverse edges point to that slot until all initializers succeed.
 */
export function placeMixedTraits(
  ctx: WorldContext,
  entity: Entity,
  configs: ConfigurableTrait[],
  into?: Archetype,
  placed = false
) {
  const batch = ctx.writeBatch;
  const instances = batch.lentTraits ?? [];
  const values = batch.lentValues ?? [];
  batch.lentTraits = batch.lentValues = undefined;
  instances.pop();
  values.pop();
  let archetype: Archetype;
  try {
    archetype = prepareTraits(ctx, entity, configs, instances, values, into);
  } catch (error) {
    discardRecords(getEntityId(entity), instances);
    returnLists(batch, instances, values);
    throw error;
  }
  commitTraits(ctx, entity, archetype, instances, values, placed);
  returnLists(batch, instances, values);
}

function prepareTraits(
  ctx: WorldContext,
  entity: Entity,
  configs: ConfigurableTrait[],
  instances: TraitInstance[],
  values: unknown[],
  into?: Archetype
) {
  const eid = getEntityId(entity);
  const graph = ctx.archetypes;
  // A load names the table. A spawn reaches it one trait at a time and makes the tables on the way.
  let archetype = into ?? graph.root;
  let hasKeys = false;
  for (let i = 0; i < configs.length; i++) {
    const config = configs[i];
    if (typeof config !== 'function' && !Array.isArray(config)) {
      if (isRelationPair(config)) preparePair(ctx, entity, config, instances, values);
      else {
        hasKeys = true;
        stageIdentifier(ctx, config, instances, values);
      }
      continue;
    }
    let trait: Trait = Array.isArray(config) ? config[0] : config;
    const machine = trait[$internal].machine;
    const selected = machine ? (selectMachineState(machine, configs) ?? machine.initial) : config;
    if (machine) {
      ensureTraitInstance(ctx, machine.trait);
      trait = Array.isArray(selected) ? selected[0] : selected;
    }
    let value: unknown = Array.isArray(selected) ? selected[1] : undefined;
    const instance = ensureTraitInstance(ctx, trait);
    if (instances.includes(instance)) continue;
    const context = instance.context;
    if (instance.splits) {
      if (into === undefined) archetype = stepArchetype(graph, archetype, instance);
      if (value !== undefined || !context.direct) value = context.rowAccessors!.init(value);
    } else context.add(ctx, eid, instance.store, value);
    instances.push(instance);
    values.push(value);
  }
  if (hasKeys) prepareIdentifiers(ctx, entity, instances, values);
  return archetype;
}

function discardRecords(eid: number, instances: TraitInstance[]) {
  for (const instance of instances) {
    const context = instance.context;
    if (context.relation) clearPairRecords(instance, eid, context.relation[$internal].exclusive);
    else if (!instance.splits && !instance.identifier) context.remove(eid, instance.store);
  }
}

/** The reserved row and all its indexes become visible together, before the first hook runs. */
function commitTraits(
  ctx: WorldContext,
  entity: Entity,
  archetype: Archetype,
  instances: TraitInstance[],
  values: unknown[],
  placed: boolean
) {
  const eid = getEntityId(entity);
  const batch = ctx.writeBatch;
  // A load places the rows of a table together before it gives each entity the rest.
  const row = placed ? getRow(ctx.archetypes, eid) : placeRow(ctx.archetypes, archetype, entity, eid);
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    const context = instance.context;
    const value = values[i];
    if (context.relation) {
      commitRelationPair(
        ctx,
        instance,
        entity,
        value as Entity,
        context.relation[$internal].exclusive,
        undefined,
        batch
      );
    } else if (instance.identifier) {
      addIdentifierPair(ctx, entity, value as IdentifierPair, batch);
    } else if (context.machine) {
      commitInitialState(ctx, entity, instance, batch);
    } else {
      if (instance.splits) context.rowAccessors!.write?.(instance.store, archetype.id, row, value);
      holdTraitMembership(eid, instance);
      if (!instance.quiet) holdPlacedTrait(ctx, instance);
    }
  }
}

function preparePair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair,
  instances: TraitInstance[],
  values: unknown[]
) {
  const { relation, target, params } = pair;
  if (!isLiveRelationTarget(ctx, target)) {
    if (assertsEnabled) throw createRelationTargetError(ctx, target);
    return;
  }
  const { trait, exclusive } = relation[$internal];
  const instance = ensureTraitInstance(ctx, trait);
  let position = 0;
  let index = instances.length;
  for (let i = 0; i < instances.length; i++) {
    if (instances[i] !== instance) continue;
    if (values[i] === target) return;
    if (exclusive) {
      index = i;
      break;
    }
    position++;
  }
  if (assertsEnabled && trait[$internal].required) assertPairRecordParams(trait.schema, params);
  instances[index] = instance;
  values[index] = target;
  initPairRecord(ctx, entity, relation, instance, position, params);
}

function stageIdentifier(
  ctx: WorldContext,
  pair: IdentifierPair,
  instances: TraitInstance[],
  values: unknown[]
) {
  const identifier = pair.identifier;
  const instance = ensureTraitInstance(ctx, identifier[$internal].trait);
  // Validation and commit must use the same key even if the input has a getter.
  const prepared = identifier(pair.target);
  const previous = instances.indexOf(instance);
  if (previous >= 0) values[previous] = prepared;
  else {
    instances.push(instance);
    values.push(prepared);
  }
}

function prepareIdentifiers(
  ctx: WorldContext,
  entity: Entity,
  instances: TraitInstance[],
  values: unknown[]
) {
  for (let i = instances.length - 1; i >= 0; i--) {
    if (instances[i].identifier) prepareIdentifier(ctx, entity, instances, values, i);
  }
}

/** Resolve a scoped key against the final parent and install the edge before the key. */
function prepareIdentifier(
  ctx: WorldContext,
  entity: Entity,
  instances: TraitInstance[],
  values: unknown[],
  index: number
) {
  const instance = instances[index];
  const pair = values[index] as IdentifierPair;
  const scope = pair.identifier[$internal].scope;
  const owners = instance.identifier!;
  if (scope) {
    for (let i = 0; i < instances.length; i++) {
      if (instances[i].trait !== scope[$internal].trait) continue;
      const parent = values[i] as Entity;
      canClaimIdentifier(ctx, entity, pair, owners.scopes?.get(parent)?.get(pair.target));
      if (i > index) {
        const edge = instances[i];
        instances.copyWithin(index + 1, index, i);
        values.copyWithin(index + 1, index, i);
        instances[index] = edge;
        values[index] = parent;
      }
      return;
    }
  }
  canClaimIdentifier(ctx, entity, pair, owners.owners.get(pair.target));
}
