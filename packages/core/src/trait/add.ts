import { isTraitQuiet } from '../archetype/graph';
import { markRow } from '../archetype/marks';
import {
  addEntityTrait,
  addSparseTraits,
  addTableTrait,
  addTraitToEntity,
  moveArchetypeEntities,
  moveEntity,
  NONE,
  placeTraits,
} from '../archetype/move';
import { readArchetypeId } from '../archetype/row-pages';
import type { Archetype } from '../archetype/types';
import { assertsEnabled } from '../build-flags';
import { publishBatch, returnLists, returnTraitList, startList } from '../command/batch';
import { deferCommand, runCommand, runRootCommand, settleWorld } from '../command/buffer';
import type { WriteBatch } from '../command/types';
import { assertEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { addIdentifierPair } from '../identifier/ownership';
import { reserveIdentifiers, reserveIdentifier } from '../identifier/reservation';
import type { IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { addMachineTrait } from '../machine/transitions';
import { reconcileBatch } from '../query/reconciliation';
import { addPairToArchetypes, canBatchAddPair } from '../relation/pair-batch';
import { addRelationPair, setRelationPairRecord } from '../relation/pairs';
import { isRelationPair } from '../relation/relation';
import { hasRelationToTarget } from '../relation/targets';
import type { RelationPair } from '../relation/types';
import { noop } from '../storage/accessors';
import type { WorldContext } from '../world/types';
import { holdTraitAdded, notifyTraitChanged } from './hooks';
import { EMPTY_MASK_PAGE } from './mask-table';
import { hasTraitMembership, holdEntityMembership, holdsTrait } from './membership';
import { getTraitInstance, registerTrait } from './registry';
import type { ConfigurableTrait, Trait, TraitInstance } from './types';

/**
 * Adds one trait to an entity. A quiet trait stored by entity id is written here. The deferred,
 * table and loud paths are functions of their own, which keeps this one small enough to inline
 * into its callers.
 */
export function addOneTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  if (assertsEnabled) assertEntityAllocated(ctx, entity);
  if (ctx.deferDepth !== 0) {
    deferAddOne(ctx, entity, config);
    return;
  }
  if (!ctx.unsettled && typeof config === 'function') {
    const instance = getTraitInstance(ctx.traitInstances, config);
    if (instance !== undefined && isTraitQuiet(instance)) {
      const context = instance.context;
      // A machine state stores directly too, and entering it is a transition.
      if (context.kind === 'trait' && context.direct) {
        const eid = getEntityId(entity);
        if (instance.splits) addQuietTableTrait(ctx, entity, eid, instance);
        else if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) === 0) {
          const add = context.add;
          if (add !== noop) add(ctx, eid, instance.store, undefined);
          holdEntityMembership(eid, instance);
        }
        return;
      }
    }
  }
  addOneLoud(ctx, entity, config);
}

function deferAddOne(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  const trait = Array.isArray(config) ? config[0] : config;
  if (typeof trait !== 'function') reserveIdentifier(ctx, entity, trait);
  const plain = typeof trait === 'function' && trait[$internal].kind === 'trait';
  deferCommand(ctx, plain ? applyAttachTrait : applyAddOne, entity, config, undefined);
}

function addQuietTableTrait(ctx: WorldContext, entity: Entity, eid: number, instance: TraitInstance) {
  if (instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true) return;
  addTableTrait(ctx, entity, instance, undefined);
  if (ctx.unsettled) settleWorld(ctx);
}

function addOneLoud(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  // A trait called with no value adds like the bare trait.
  if (Array.isArray(config) && config[1] === undefined && typeof config[0] === 'function') {
    addOneTrait(ctx, entity, config[0] as ConfigurableTrait);
    return;
  }
  runRootCommand(ctx, applyAddOne, entity, config, undefined);
}

/**
 * Only bare defaults are safe to repeat. Even a scalar override can have a getter or a proxy
 * that must run once for each entity in view order.
 */
export function addTraitsToArchetypes(
  ctx: WorldContext,
  archetypes: Archetype[],
  traits: ConfigurableTrait[]
): boolean {
  if (ctx.archetypes.leaving !== undefined) return false;
  const batch = ctx.writeBatch;
  let added: TraitInstance[] | undefined;
  let quiet = true;
  let paired = false;
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    if (isRelationPair(trait) && canBatchAddPair(ctx, trait)) {
      paired = true;
      continue;
    }
    if (
      typeof trait !== 'function' ||
      trait[$internal].kind !== 'trait' ||
      !trait[$internal].direct
    ) {
      quiet = false;
      break;
    }
    let instance: TraitInstance | undefined = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) {
      // Registration callbacks can observe order and install hooks on any earlier trait.
      if (ctx.traitRegisteredSubscriptions.size !== 0 || trait[$internal].onRegister !== undefined) {
        quiet = false;
        break;
      }
      instance = registerTrait(ctx, trait);
    }
    if (!isTraitQuiet(instance)) {
      quiet = false;
      break;
    }
    if (added === undefined) {
      added = startList(batch.lentTraits, instance);
      batch.lentTraits = undefined;
    } else if (!added.includes(instance)) added.push(instance);
  }
  if (quiet && paired) {
    for (let i = 0; i < traits.length; i++) {
      const pair = traits[i];
      if (isRelationPair(pair)) addPairToArchetypes(ctx, archetypes, pair);
    }
  }
  if (added === undefined) return quiet;
  // Rows leave the archetypes with their traits, so everything else is written first.
  if (quiet) moveArchetypeEntities(ctx, archetypes, added, NONE);
  returnTraitList(batch, added);
  return quiet;
}

/** Adds several traits from an array already owned by the entry point. */
export function addManyTraits(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  if (assertsEnabled) assertEntityAllocated(ctx, entity);
  if (traits.length === 0) return;
  if (ctx.deferDepth !== 0) {
    reserveIdentifiers(ctx, entity, traits);
    deferCommand(ctx, applyAddSeveral, entity, traits, undefined);
  } else runRootCommand(ctx, applyAddSeveral, entity, traits, undefined);
}

export /* @inline */ function addTrait(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[]
) {
  if (assertsEnabled) {
    assertEntityAllocated(ctx, entity);
  }
  if (traits.length === 1) addOneTrait(ctx, entity, traits[0]);
  else if (traits.length !== 0) runAddRest(ctx, entity, ...traits);
}

/** Only a command with several arguments needs its own array. */
export function runAddRest(ctx: WorldContext, entity: Entity, ...traits: ConfigurableTrait[]) {
  addManyTraits(ctx, entity, traits);
}

/** Adds traits to a live entity inside the caller's defer scope. */
export function applyAddTrait(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  if (traits.length === 1) applyAddOne(ctx, entity, traits[0]);
  else applyAddSeveral(ctx, entity, traits);
}

/**
 * One trait is one edge of the entity's archetype. It takes the trait itself, so the common add
 * needs no argument array, and it is the command a deferred add of one trait logs.
 */
export function applyAddOne(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  let trait: Trait;
  let params: Record<string, any> | undefined;
  if (typeof config === 'function') {
    trait = config as Trait;
  } else if (Array.isArray(config)) {
    trait = config[0];
    params = config[1];
  } else {
    if (isRelationPair(config)) addRelationPair(ctx, entity, config, undefined);
    else addIdentifierPair(ctx, entity, config, undefined);
    return;
  }
  // One instance load serves the membership check, registration and the add.
  const eid = getEntityId(entity);
  let instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance !== undefined && holdsTrait(ctx, eid, instance)) return;
  if (trait[$internal].kind === 'machine') {
    addMachineTrait(ctx, entity, trait, params, [config], undefined);
    return;
  }
  if (instance === undefined) instance = registerTrait(ctx, trait);
  addTraitToEntity(ctx, entity, instance, params);
}

/**
 * Adds several traits as one change. Plain traits alone are one move, which places them, tells
 * the queries once and then runs the hooks. A pair, an identifier or a machine state is written
 * by its own domain, so the first of them makes the rest of the add a batch.
 */
function applyAddSeveral(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  const batch = ctx.writeBatch;
  // A row moves once, so every value is gathered before anything is stored.
  let added: TraitInstance[] | undefined;
  let values: unknown[] | undefined;
  let hasTable = false;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    let trait: Trait | undefined;
    let params: Record<string, any> | undefined;
    if (typeof config === 'function') trait = config as Trait;
    else if (Array.isArray(config)) {
      trait = config[0];
      params = config[1];
    }
    if (trait === undefined || trait[$internal].kind === 'machine') {
      applyAddBatch(ctx, entity, traits, i, added, values);
      return;
    }
    const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
    // A trait the entity holds or an earlier config adds is skipped.
    const held = instance.splits
      ? instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true
      : (instance.masks[pageId][slot] & instance.bitflag) !== 0;
    if (held || (added !== undefined && added.includes(instance))) {
      continue;
    }
    if (instance.splits) hasTable = true;
    if (added === undefined) {
      added = startList(batch.lentTraits, instance);
      values = startList(batch.lentValues, params);
      batch.lentTraits = batch.lentValues = undefined;
    } else {
      added.push(instance);
      values!.push(params);
    }
  }
  if (added !== undefined) {
    if (hasTable) moveEntity(ctx, entity, added, values!, NONE);
    else addSparseTraits(ctx, entity, eid, added, values!);
    returnLists(batch, added, values!);
  }
}

/**
 * The rest of an add from its first pair, identifier or machine state on, in three phases. Write
 * puts every argument in place. Plain traits that follow one another are placed in one move, and
 * the others are written by their own domains, which take the batch and leave their later phases
 * to it. Reconcile then matches queries against the final state, and notify runs hooks in argument
 * order. The plain traits gathered before the first of the others come along.
 */
function applyAddBatch(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[],
  from: number,
  added: TraitInstance[] | undefined,
  values: unknown[] | undefined
) {
  const batch = ctx.writeBatch;
  // Publish only the work owned by this batch.
  const traitStart = batch.traitCount;
  const flippedStart = batch.flippedCount;
  const updateStart = batch.updateCount;
  const hookStart = batch.hookCount;
  const eid = getEntityId(entity);
  try {
    for (let i = from; i < traits.length; i++) {
      const config = traits[i];
      let trait: Trait | undefined;
      let params: Record<string, any> | undefined;
      if (typeof config === 'function') trait = config as Trait;
      else if (Array.isArray(config)) {
        trait = config[0];
        params = config[1];
      }
      if (trait === undefined || trait[$internal].kind === 'machine') {
        if (added !== undefined) {
          placeGained(ctx, entity, batch, added, values!);
          added = values = undefined;
        }
        if (trait === undefined) {
          addBatchPair(ctx, entity, config as RelationPair | IdentifierPair, traits, i, batch);
        } else if (!hasTraitMembership(ctx, entity, trait)) {
          addMachineTrait(ctx, entity, trait, params, traits, batch);
        }
        continue;
      }
      const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
      if (holdsTrait(ctx, eid, instance) || (added !== undefined && added.includes(instance))) {
        continue;
      }
      if (added === undefined) {
        added = startList(batch.lentTraits, instance);
        values = startList(batch.lentValues, params);
        batch.lentTraits = batch.lentValues = undefined;
      } else {
        added.push(instance);
        values!.push(params);
      }
    }
    if (added !== undefined) placeGained(ctx, entity, batch, added, values!);
  } finally {
    // An argument that fails leaves the ones before it added, so they still publish.
    publishBatch(
      ctx,
      entity,
      batch,
      traitStart,
      flippedStart,
      updateStart,
      hookStart,
      reconcileBatch
    );
  }
}

/** The write phase of plain traits in a batch. They reconcile and notify with the rest of it. */
function placeGained(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  added: TraitInstance[],
  values: unknown[]
) {
  placeTraits(ctx, entity, added, values);
  for (let i = 0; i < added.length; i++) {
    batch.traits[batch.traitCount++] = added[i];
    holdTraitAdded(batch, added[i], undefined);
  }
  returnLists(batch, added, values);
}

/**
 * The whole add of one plain trait to an entity, written once for each storage. An entity method
 * calls the one its trait carries with nothing decided before. The steps a trait stored by
 * entity id takes are then compiled from what such traits have done and never from what table
 * traits did, whatever else the program has run and whichever storage the trait was in before.
 */
export function attachEntityTrait(
  entity: Entity,
  trait: Trait,
  value: unknown,
  config: ConfigurableTrait
) {
  const eid = getEntityId(entity);
  const pageIndex = eid >>> 10;
  const ctx = sharedPageOwners[pageIndex];
  if (ctx === null) return;
  if (ctx.deferDepth !== 0) {
    deferCommand(ctx, applyAttachTrait, entity, config, undefined);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait);
  // The entity's world may keep in tables a trait another world stores by entity id.
  if (instance !== undefined && !instance.splits && !ctx.unsettled && instance.quiet) {
    const page = instance.masks[pageIndex];
    if (page !== EMPTY_MASK_PAGE) {
      const slot = (eid << 22) >>> 20;
      const mask = page[slot];
      const bit = instance.bitflag;
      if ((mask & bit) !== 0) return;
      const traitCtx = instance.context;
      if (traitCtx.direct && value === undefined) {
        const add = traitCtx.add;
        if (add !== noop) add(ctx, eid, instance.store, value);
        page[slot] = mask | bit;
        instance.membership++;
        const marks = instance.marks;
        if (marks !== null) markRow(marks, eid);
        instance.version++;
        return;
      }
    }
  }
  runCommand(ctx, applyAttachTrait, entity, config, undefined);
}

/**
 * Deferred single-trait add shared by both storages so settleWorld sees one call target before
 * and after promotion. Table work stays out of line so it does not consume settleWorld's inlining
 * budget ahead of sparse adds.
 */
function applyAttachTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  const bare = typeof config === 'function';
  const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? registerTrait(ctx, trait);
  const eid = getEntityId(entity);
  const value = bare ? undefined : (config as [Trait, unknown])[1];
  if (instance.splits) {
    applyAttachTableSlow(ctx, entity, eid, instance, value);
    return;
  }
  if ((instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag) !== 0) return;
  const traitCtx = instance.context;
  if (isTraitQuiet(instance) && traitCtx.direct && value === undefined) {
    if (traitCtx.add !== noop) traitCtx.add(ctx, eid, instance.store, value);
    holdEntityMembership(eid, instance);
    return;
  }
  addEntityTrait(ctx, entity, instance, value);
}

function applyAttachTableSlow(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  instance: TraitInstance,
  value: unknown
) {
  if (instance.inArchetype[readArchetypeId(ctx.archetypes.rows, eid)] === true) return;
  addTableTrait(ctx, entity, instance, value);
}

/** A scoped identifier can depend on a later relation in this batch. */
function addBatchPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair | IdentifierPair,
  traits: ConfigurableTrait[],
  offset: number,
  batch: WriteBatch
) {
  if (isRelationPair(pair)) {
    addRelationPair(ctx, entity, pair, batch);
    return;
  }
  // Apply a following parent first so the identifier never claims a temporary root key.
  const scope = pair.identifier[$internal].scope;
  if (scope !== undefined) {
    for (let i = offset + 1; i < traits.length; i++) {
      const next = traits[i];
      if (isRelationPair(next) && next.relation === scope) {
        addRelationPair(ctx, entity, next, batch);
        break;
      }
    }
  }
  addIdentifierPair(ctx, entity, pair, batch);
}

/** Set the value where the trait or pair is present and add it with the value where it is absent. */
export /* @inline */ function upsertTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any
) {
  if (assertsEnabled) {
    assertEntityAllocated(ctx, entity);
  }

  if (ctx.deferDepth === 0 && typeof trait === 'function' && hasTraitMembership(ctx, entity, trait)) {
    // Upsert takes no callback, so the value is written as given.
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    instance.set(ctx, getEntityId(entity), instance.store, value);
    notifyTraitChanged(ctx, entity, instance);
  } else /* @cold */ {
    // Pairs and additions run out of line so the present trait write stays small enough to inline.
    // Inside a scope the whole upsert waits, since whether the trait is present is decided then.
    runCommand(ctx, applyUpsertTrait, entity, trait, value);
  }
}

/** The upsert as a command. Presence is checked when it applies, so the last upsert wins. */
export function applyUpsertTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any
) {
  if (typeof trait === 'function') {
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance !== undefined && hasTraitMembership(ctx, entity, trait)) {
      instance.set(ctx, getEntityId(entity), instance.store, value);
      notifyTraitChanged(ctx, entity, instance);
    } else {
      applyAddOne(ctx, entity, [trait, value]);
    }
  } else if (
    typeof trait.target === 'number' &&
    hasRelationToTarget(ctx, trait.relation, entity, trait.target)
  ) {
    setRelationPairRecord(ctx, entity, trait, value, true);
  } else {
    // The relation call validates the target and builds the pair that carries the value.
    addRelationPair(ctx, entity, trait.relation(trait.target!, value), undefined);
  }
}
