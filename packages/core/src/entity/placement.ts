import { holdPlacedTrait, placeWithTraits } from '../archetype/move';
import { canClaimIdentifier, findIdentifierOwners, takeIdentifier } from '../identifier/ownership';
import type { IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { commitInitialState, prepareInitialState } from '../machine/transitions';
import { commitRelationPair } from '../relation/pairs';
import { clearPairRecords, preparePairRecord } from '../relation/records';
import type { RelationPair } from '../relation/types';
import type { ConfigurableTrait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { getEntityId } from './handle';
import { getSpawnPlan } from './spawn-plan';
import type { SpawnPart, SpawnPlan } from './spawn-plan';
import type { Entity } from './types';

/**
 * Places a new entity with everything its spawn names. The spawn owns the list of configs and
 * leaves it to the placement to rearrange.
 */
export function placeEntity(ctx: WorldContext, entity: Entity, configs: ConfigurableTrait[]) {
  const plan = getSpawnPlan(ctx, configs);
  if (plan.parts !== undefined) placeWithParts(ctx, entity, plan, configs);
  else if (placeWithTraits(ctx, entity, getEntityId(entity), plan, configs)) {
    holdPlacedTraits(ctx, plan.instances);
  }
}

function holdPlacedTraits(ctx: WorldContext, instances: TraitInstance[]) {
  for (let i = 0; i < instances.length; i++) holdPlacedTrait(ctx, instances[i]);
}

/**
 * Each domain prepares its parts under the reserved id, where nothing can find them. The row and
 * the plain traits follow, and then each domain commits its parts. Whatever fails does so before
 * the row exists, and what was prepared is discarded. Subscribers hear of everything in the order
 * the spawn names it.
 */
function placeWithParts(
  ctx: WorldContext,
  entity: Entity,
  plan: SpawnPlan,
  configs: ConfigurableTrait[]
) {
  gatherParts(plan, configs);
  const eid = getEntityId(entity);
  const instances = plan.instances;
  const parts = plan.parts!;
  let prepared = 0;
  let held: boolean;
  try {
    for (; prepared < parts.length; prepared++) {
      preparePart(ctx, entity, parts, parts[prepared], configs);
    }
    held = placeWithTraits(ctx, entity, eid, plan, configs);
  } catch (error) {
    for (let i = 0; i < prepared; i++) discardPart(eid, parts[i].instance);
    throw error;
  }
  let told = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (held) while (told < part.traitsBefore) holdPlacedTrait(ctx, instances[told++]);
    commitPart(ctx, entity, part, configs);
  }
  if (held) while (told < instances.length) holdPlacedTrait(ctx, instances[told++]);
}

/** Moves the parts behind the plain traits, which are placed from the front of the list. */
function gatherParts({ instances, partIndices }: SpawnPlan, configs: ConfigurableTrait[]) {
  for (let i = partIndices.length - 1; i >= 0; i--) {
    const slot = instances.length + i;
    if (partIndices[i] === slot) continue;
    const part = configs[partIndices[i]];
    for (let j = partIndices[i]; j < slot; j++) configs[j] = configs[j + 1];
    configs[slot] = part;
  }
}

/**
 * Lets the domain of a part check it and make its record. One that throws leaves nothing behind,
 * and one that is refused without an error is left out of the list.
 */
function preparePart(
  ctx: WorldContext,
  entity: Entity,
  parts: SpawnPart[],
  { instance, slot, position, scopeSlot }: SpawnPart,
  configs: ConfigurableTrait[]
) {
  const config = configs[slot];
  let accepted = true;
  if (instance.context.relation !== null) {
    const pair = config as RelationPair;
    const index = position === 0 ? 0 : findPairIndex(parts, instance, slot, configs);
    accepted = index !== -1 && preparePairRecord(ctx, entity, instance, pair, index);
  } else if (instance.identifier !== undefined) {
    const pair = config as IdentifierPair;
    const owners = findIdentifierOwners(instance.identifier, getScope(configs, scopeSlot));
    accepted = canClaimIdentifier(ctx, entity, pair, owners?.get(pair.target));
  } else prepareInitialState(ctx, entity, instance, Array.isArray(config) ? config[1] : undefined);
  if (!accepted) (configs as unknown[])[slot] = undefined;
}

/** The place of a pair among the accepted pairs of its relation, or -1 when its target repeats. */
function findPairIndex(
  parts: SpawnPart[],
  instance: TraitInstance,
  slot: number,
  configs: ConfigurableTrait[]
): number {
  const target = (configs[slot] as RelationPair).target;
  let index = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.instance !== instance || part.slot >= slot) continue;
    const earlier = configs[part.slot] as RelationPair | undefined;
    if (earlier === undefined) continue;
    if (earlier.target === target) return -1;
    index++;
  }
  return index;
}

function discardPart(eid: number, instance: TraitInstance) {
  const { relation, remove } = instance.context;
  if (relation !== null) clearPairRecords(instance, eid, relation[$internal].exclusive);
  else if (instance.identifier === undefined) remove(eid, instance.store);
}

function commitPart(
  ctx: WorldContext,
  entity: Entity,
  { instance, slot, scopeSlot }: SpawnPart,
  configs: ConfigurableTrait[]
) {
  const config = configs[slot] as RelationPair | IdentifierPair | undefined;
  const relation = instance.context.relation;
  const batch = ctx.writeBatch;
  if (relation !== null) {
    if (config === undefined) return;
    const target = config.target as Entity;
    const exclusive = relation[$internal].exclusive;
    commitRelationPair(ctx, instance, entity, target, exclusive, undefined, batch);
  } else if (instance.identifier === undefined) commitInitialState(ctx, entity, instance, batch);
  else if (config !== undefined) {
    const scope = getScope(configs, scopeSlot);
    takeIdentifier(ctx, entity, instance, config as IdentifierPair, scope, batch);
  }
}

/* @inline */ function getScope(configs: ConfigurableTrait[], slot: number): Entity | undefined {
  if (slot === -1) return undefined;
  return (configs[slot] as RelationPair | undefined)?.target as Entity | undefined;
}
