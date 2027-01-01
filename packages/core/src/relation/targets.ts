import { assertsEnabled } from '../build-flags';
import {
  assertEntityAllocated,
  createEntityNotAliveError,
  isEntityAlive,
} from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { createSlotPage, growPageTable, setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  clearTarget,
  firstTargetInPages,
  hasTargetInPages,
  NO_TARGET,
  readTarget,
  readTargetList,
} from './target-pages';
import type {
  Relation,
  RelationPair,
  RelationSourcePages,
  RelationSources,
  RelationTargetPages,
} from './types';

export /* @inline @pure */ function getExclusiveTarget(
  ctx: WorldContext,
  relation: Relation,
  entity: Entity
): Entity | undefined {
  const instance = ctx.traitInstances[relation[$internal].trait.id];
  return firstTargetInPages(instance?.relationTargets, entity, true);
}

/** Liveness in this index also establishes world membership. */
export /* @inline @pure */ function isLiveRelationTarget(
  ctx: WorldContext,
  target: unknown
): target is Entity {
  return typeof target === 'number' && isEntityAlive(ctx.entityIndex, target as Entity);
}

export const createRelationTargetError = (ctx: WorldContext, target: unknown): Error => {
  if (typeof target !== 'number') {
    return new Error(
      'Koota: [RELATION_TARGET] Adding or setting a relation requires one entity target. Wildcards and query filters cannot be written.'
    );
  }
  if (ctx.entityIndex.allocator.pageOwners[getEntityId(target as Entity) >>> 10] !== ctx) {
    return new Error(
      `Koota: [RELATION_WORLD] Relation target ${target} must belong to the source world.`
    );
  }
  return createEntityNotAliveError(target as Entity);
};

/** The sources listed for the entity with a target id, if there are any. */
export /* @inline @pure */ function readRelationSources(
  buckets: RelationSourcePages,
  targetId: number
): RelationSources | undefined {
  const page = buckets[targetId >>> 10];
  return page === undefined ? undefined : page[targetId & 1023];
}

/** Exported so the build can expand the functions that hand it out into other modules. */
export const EMPTY_ENTITY_ARRAY: readonly Entity[] = Object.freeze([]) as readonly Entity[];

/**
 * Sets a bit of an id's target flags. Bit 1 marks an id that a relation has pointed at. Destroy
 * releases sources only for an id that carries it, so an entity nothing ever pointed at skips that
 * work. It stays with the id, so a later entity on it only pays a check that finds nothing. Bit 4
 * marks an entity whose queries as a target have subscribers. They go when it is destroyed, so
 * it is destroyed on its own and not among the rows nobody is told about. Bit 8 marks an entity
 * that has had a subscriber of its own, on a trait or a machine, and is cleared with them when it
 * is destroyed.
 */
export function flagTarget(ctx: WorldContext, id: number, bit: 1 | 4 | 8) {
  const flags =
    ctx.targetFlags[id >>> 10] ?? setPage(ctx.targetFlags, id >>> 10, new Uint8Array(1024));
  flags[id & 1023] |= bit;
}

/**
 * Whether an entity can have subscribers of its own. A spawn or destroy of one that cannot tells
 * only who follows its traits on every entity, whatever follows them on another.
 */
export /* @inline @pure */ function hasOwnSubscribers(ctx: WorldContext, id: number): boolean {
  const flags = ctx.targetFlags[id >>> 10];
  return flags !== undefined && (flags[id & 1023] & 8) !== 0;
}

/**
 * The sources of whatever entity has a target id. A relation that has not listed any yet lists them
 * all from the targets, and every later pair keeps the lists up to date. A pair comes and goes in
 * both directions in one step with nobody told in between, so this can run at any moment.
 */
export function findRelationSources(
  ctx: WorldContext,
  traitData: TraitInstance,
  targetId: number
): RelationSources | undefined {
  if (traitData.relationSourcesByTarget === undefined) {
    if (traitData.relationTargets === undefined) return undefined;
    listRelationSources(ctx, traitData, traitData.relationTargets);
  }
  return readRelationSources(traitData.relationSourcesByTarget!, targetId);
}

function listRelationSources(
  ctx: WorldContext,
  traitData: TraitInstance,
  pages: RelationTargetPages
) {
  traitData.relationSourcesByTarget = [];
  const { exclusive } = traitData.context.relation![$internal];
  const { dense, sparse } = ctx.entityIndex;
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p];
    if (page === undefined) continue;
    for (let o = 0; o < page.length; o++) {
      const slot = (p << 10) | o;
      if (exclusive) {
        const target = (page as Int32Array)[o] as Entity;
        if (target === NO_TARGET) continue;
        openRelationSources(ctx, traitData, target)!.push(dense[sparse[slot]]);
      } else {
        const targets = (page as (Entity[] | undefined)[])[o];
        if (targets === undefined) continue;
        for (let i = 0; i < targets.length; i++) {
          openRelationSources(ctx, traitData, targets[i])!.push(dense[sparse[slot]]);
        }
      }
    }
  }
}

/** Appends the entity to the sources of a target, if the relation lists them. */
export function addToRelationSources(
  ctx: WorldContext,
  traitData: TraitInstance,
  entity: Entity,
  target: Entity
): void {
  const sources = openRelationSources(ctx, traitData, target);
  if (sources !== undefined) addRelationSource(traitData, sources, entity, target);
}

/**
 * The bucket that takes the sources of a target, or nothing for a relation that has not listed any
 * yet. Either way the id of the target is flagged, which sends destroy to its sources.
 */
export /* @inline */ function openRelationSources(
  ctx: WorldContext,
  traitData: TraitInstance,
  target: Entity
): RelationSources | undefined {
  const targetId = getEntityId(target);
  const buckets = traitData.relationSourcesByTarget;
  if (buckets === undefined) {
    if (traitData.lastFlaggedId !== targetId) {
      flagTarget(ctx, targetId, 1);
      traitData.lastFlaggedId = targetId;
    }
    return undefined;
  }
  const page =
    buckets[targetId >>> 10] ?? setPage(buckets, targetId >>> 10, createSlotPage<RelationSources>());
  let bucket = page[targetId & 1023];
  if (bucket === undefined) {
    // A bucket outlives its entity, so the id keeps its flag too.
    bucket = page[targetId & 1023] = Object.assign([], { revision: 0 });
    flagTarget(ctx, targetId, 1);
  }
  bucket.target = target;
  return bucket;
}

export /* @inline */ function addRelationSource(
  traitData: TraitInstance,
  bucket: RelationSources,
  entity: Entity,
  target: Entity
) {
  bucket.revision++;
  bucket.push(entity);
  if (traitData.relationSlots !== undefined) {
    recordRelationSlot(traitData, entity, target, bucket.length - 1);
  }
}

/** Records where an entity sits in the bucket of a target it holds. */
function recordRelationSlot(
  traitData: TraitInstance,
  entity: Entity,
  target: Entity,
  slot: number
): void {
  const eid = getEntityId(entity);
  const slots = traitData.relationSlots!;
  const page = slots[eid >>> 10] ?? setPage(slots, eid >>> 10, createSlotPage<number | number[]>());
  // An exclusive relation keeps one target per entity and any other a list of them. A target
  // that was just added is the last of its list, so the search starts there.
  if (traitData.context.relation![$internal].exclusive) page[eid & 1023] = slot;
  else {
    const targets = readTargetList(traitData.relationTargets, entity)!;
    const held = (page[eid & 1023] ??= []) as number[];
    const index = targets.lastIndexOf(target);
    // Indexing walks the targets in the order of their ids, so a list is filled up to its slot.
    if (held.length < index) growPageTable(held, index, -1);
    held[index] = slot;
  }
}

/** Indexes every pair of a relation. Runs once, when a large bucket first needs a scan. */
function indexRelationSources(traitData: TraitInstance): void {
  traitData.relationSlots = [];
  const buckets = traitData.relationSourcesByTarget!;
  for (let p = 0; p < buckets.length; p++) {
    const page = buckets[p];
    if (page === undefined) continue;
    for (let o = 0; o < page.length; o++) {
      const bucket = page[o];
      if (bucket === undefined) continue;
      for (let slot = 0; slot < bucket.length; slot++) {
        recordRelationSlot(traitData, bucket[slot], bucket.target!, slot);
      }
    }
  }
}

/**
 * The slot an indexed relation recorded for an entity under the target at an index of its list,
 * or -1 when the entity no longer sits there. Indexes the relation on first use.
 */
function findRelationSlot(
  traitData: TraitInstance,
  bucket: RelationSources,
  entity: Entity,
  targetIndex: number
): number {
  if (traitData.relationSlots === undefined) indexRelationSources(traitData);
  const eid = getEntityId(entity);
  const held = traitData.relationSlots![eid >>> 10]?.[eid & 1023];
  const slot: number | undefined = typeof held === 'number' ? held : held?.[targetIndex];
  return slot !== undefined && bucket[slot] === entity ? slot : -1;
}

/**
 * Takes the entity out of the sources of a target. `targetIndex` is where the target sits in the
 * entity's own list. The last source moves into the gap.
 */
export function removeFromRelationSources(
  traitData: TraitInstance,
  entity: Entity,
  target: Entity,
  targetIndex: number
): void {
  const buckets = traitData.relationSourcesByTarget;
  if (buckets === undefined) return;
  const bucket =
    readRelationSources(buckets, getEntityId(target)) ?? (EMPTY_ENTITY_ARRAY as RelationSources);
  const last = bucket.length - 1;
  let slot: number;
  // A dying target walks its sources from the end, so the last slot is checked first.
  if (bucket[last] === entity) slot = last;
  else if (traitData.relationSlots === undefined && last < 64) slot = bucket.indexOf(entity);
  else slot = findRelationSlot(traitData, bucket, entity, targetIndex);
  if (slot === -1) {
    if (assertsEnabled) {
      throw new Error(
        `Koota: [RELATION_INDEX] A forward relation is missing its reverse source. Entity ${entity}, target ${target}, trait ${traitData.trait.id}.`
      );
    }
    return;
  }
  if (slot !== last) {
    const moved = bucket[last];
    bucket[slot] = moved;
    if (traitData.relationSlots !== undefined) recordRelationSlot(traitData, moved, target, slot);
  }
  bucket.revision++;
  bucket.pop();
}

/** Takes every pair of a dying entity out of both directions and returns the targets it had. */
export /* @inline */ function takeRelationTargets(
  instance: TraitInstance,
  entity: Entity
): Entity | readonly Entity[] {
  const targets = getStoredRelationTargets(instance, entity);
  const eid = getEntityId(entity);
  const p = eid >>> 10;
  const o = eid & 1023;
  instance.version++;
  if (typeof targets === 'number') {
    removeFromRelationSources(instance, entity, targets, 0);
    clearTarget(instance, instance.relationTargets![p]!, o);
  } else if (targets.length !== 0) {
    for (let i = 0; i < targets.length; i++) {
      removeFromRelationSources(instance, entity, targets[i], i);
    }
    (instance.relationTargets![p] as (Entity[] | undefined)[])[o] = undefined;
    const slots = instance.relationSlots?.[p];
    if (slots !== undefined) slots[o] = undefined;
  }
  return targets;
}

/**
 * Get the targets for a relation on an entity.
 * Returns an array of target entity IDs.
 */
export /* @inline */ function getRelationTargets(
  ctx: WorldContext,
  relation: Relation<Trait>,
  entity: Entity
): readonly Entity[] {
  if (assertsEnabled) {
    assertEntityAllocated(ctx, entity);
  }

  const relationCtx = relation[$internal];

  const traitData = getTraitInstance(ctx.traitInstances, relationCtx.trait);
  if (!relationCtx.exclusive)
    return readTargetList(traitData?.relationTargets, entity)?.slice() ?? [];
  const target = readTarget(traitData?.relationTargets, entity);
  return target === NO_TARGET ? [] : [target];
}

/**
 * The targets an entity holds, for code that tells about the pairs of either kind of relation: the
 * handle of an exclusive one or a list, which is empty when there is nothing to tell.
 */
export /* @inline */ function getStoredRelationTargets(
  instance: TraitInstance,
  entity: Entity
): Entity | readonly Entity[] {
  if (!instance.context.relation![$internal].exclusive)
    return readTargetList(instance.relationTargets, entity) ?? EMPTY_ENTITY_ARRAY;
  const target = readTarget(instance.relationTargets, entity);
  return target === NO_TARGET ? EMPTY_ENTITY_ARRAY : target;
}

export /* @inline */ function getFirstRelationTarget(
  ctx: WorldContext,
  relation: Relation<Trait>,
  entity: Entity
): Entity | undefined {
  if (assertsEnabled) {
    assertEntityAllocated(ctx, entity);
  }

  const def = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, def.trait);
  return firstTargetInPages(instance?.relationTargets, entity, def.exclusive);
}

export /* @inline @pure */ function getTargetIndex(
  ctx: WorldContext,
  relation: Relation<Trait>,
  entity: Entity,
  target: Entity
): number {
  const def = relation[$internal];
  const traitData = getTraitInstance(ctx.traitInstances, def.trait);
  if (def.exclusive)
    return hasTargetInPages(traitData?.relationTargets, entity, target, true) ? 0 : -1;
  return readTargetList(traitData?.relationTargets, entity)?.indexOf(target) ?? -1;
}

export /* @inline @pure */ function hasRelationToTarget(
  ctx: WorldContext,
  relation: Relation<Trait>,
  entity: Entity,
  target: Entity
): boolean {
  const def = relation[$internal];
  const traitData = getTraitInstance(ctx.traitInstances, def.trait);
  return hasTargetInPages(traitData?.relationTargets, entity, target, def.exclusive);
}

function getRelationSourceBucket(ctx: WorldContext, relation: Relation<Trait>, target: Entity) {
  const traitData = getTraitInstance(ctx.traitInstances, relation[$internal].trait);
  if (traitData === undefined) return undefined;
  const bucket = findRelationSources(ctx, traitData, getEntityId(target));
  if (bucket?.target === target) return bucket;
}

/**
 * The entities that hold a relation to a target, as the reverse index stores them. A walk runs
 * inside a defer scope, so the list holds still while hooks run. Copy it to keep it.
 */
export function getRelationSources(
  ctx: WorldContext,
  relation: Relation<Trait>,
  target: Entity
): readonly Entity[] {
  return getRelationSourceBucket(ctx, relation, target) ?? EMPTY_ENTITY_ARRAY;
}

export function hasRelationTargetInSet(
  ctx: WorldContext,
  relation: Relation<Trait>,
  entity: Entity,
  matches: { has(entity: number): boolean }
): boolean {
  const def = relation[$internal];
  const traitData = getTraitInstance(ctx.traitInstances, def.trait);
  if (def.exclusive) {
    const target = readTarget(traitData?.relationTargets, entity);
    return target !== NO_TARGET && matches.has(target);
  }
  const targets = readTargetList(traitData?.relationTargets, entity);
  if (targets === undefined) return false;
  for (let i = 0; i < targets.length; i++) if (matches.has(targets[i])) return true;
  return false;
}

/**
 * Check if an entity has a concrete relation pair (specific target or wildcard).
 * Does not handle targetQuery. The query layer and the trait ops resolve that.
 */
export /* @inline @pure */ function hasRelationPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair
): boolean {
  const target = pair.target;
  if (target === undefined) return false;
  const def = pair.relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, def.trait);
  return hasTargetInPages(instance?.relationTargets, entity, target, def.exclusive);
}
