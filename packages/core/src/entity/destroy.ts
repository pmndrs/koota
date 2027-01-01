import { isArchetypeQuiet, trackingReaderSlots } from '../archetype/graph';
import { getArchetype, holdDyingRow, releaseDyingRow, releaseRow } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { assertsEnabled } from '../build-flags';
import { runHeldHooks } from '../command/batch';
import { deferCommand, runRootCommand } from '../command/buffer';
import { DESTROY_ENTITY } from '../command/ops';
import { removeDyingIdentifier } from '../identifier/ownership';
import { $internal } from '../internal';
import { removeDyingState } from '../machine/transitions';
import { getWatchers } from '../query/archetypes';
import { evictEntityFromQuery } from '../query/membership';
import { dropTargetSubscriptions } from '../query/hooks';
import {
  exitTraitlessQueries,
  reconcileDyingTraitQueries,
  tellWatchers,
} from '../query/reconciliation';
import { dropTargetQueries } from '../query/registry';
import { batchQueryUpdates } from '../query/updates';
import { AWAITING_BIT, queueOwnedTargets, releaseDependents } from '../relation/cascade';
import { removeDyingPairs } from '../relation/pairs';
import { noop } from '../storage/accessors';
import { clearEntitySubscriptions } from '../trait/hooks';
import {
  clearDyingTraitMembership,
  dropQuietMembership,
  getRemovalWords,
  joinRemovalWords,
} from '../trait/membership';
import { insertTrait } from '../trait/registry';
import { emitHeldRemoval } from '../trait/remove';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  releaseReservation,
  assertAllocatedOrWorldDestroyed,
  freeEntity,
  freeEntityAt,
  isEntityAlive,
} from './entity-index';
import { hasOwnSubscribers } from './flags';
import { getEntityId } from './handle';
import type { Entity } from './types';

/** A wave limit can discard spawn commands whose handles have already escaped. */
export function discardReservedSpawns(ctx: WorldContext) {
  const index = ctx.entityIndex;
  while (index.allocatedCount !== index.aliveCount) {
    const entity = index.dense[index.aliveCount];
    releaseUnpublishedEntity(ctx, entity);
  }
}

export function releaseUnpublishedEntity(ctx: WorldContext, entity: Entity) {
  releaseReservation(ctx.entityIndex, entity);
  const eid = getEntityId(entity);
  if (hasOwnSubscribers(ctx, eid)) clearEntitySubscriptions(ctx, entity);
  const queries = ctx.targetQueries[eid >>> 10]?.[eid & 1023];
  if (queries) dropTargetQueries(ctx, queries, entity);
  dropTargetSubscriptions(ctx, entity);
}

export function destroyEntity(ctx: WorldContext, entity: Entity) {
  if (assertsEnabled) {
    assertAllocatedOrWorldDestroyed(ctx, entity);
  }
  if (ctx.deferDepth !== 0) deferCommand(ctx, DESTROY_ENTITY, entity, undefined, undefined);
  else runRootCommand(ctx, applyDestroyEntity, entity, undefined, undefined);
}

/**
 * The destroy as a command. An entity that nobody follows releases its row and id here. One that
 * only watched queries follow tells them from a list. Any other leaves by the cascade, which has
 * to find it intact, so nothing is written before the last question is asked. An unwatched
 * tracking query also needs to forget the entity if it is in the last batch. The steps are
 * written in place where they can be, which keeps this function above the 460 bytes TurboFan
 * inlines. It then compiles on its own, with room to inline what it calls, and does not depend on
 * the size of the loop that destroys.
 */
export function applyDestroyEntity(ctx: WorldContext, entity: Entity) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const offset = eid & 1023;
  const flags = ctx.entityFlags[pageId];
  if (
    (flags !== undefined && flags[offset] !== 0) ||
    ctx.entityDestroySubscriptions.size !== 0 ||
    ctx.notQueries.length !== 0 ||
    ctx.targetQueries[pageId]?.[offset] !== undefined
  ) {
    return destroyCascade(ctx, entity);
  }
  const index = ctx.entityIndex;
  const denseIdx = index.sparse[eid];
  // An id past the allocator's pages has no place, and a stale handle finds another one there.
  if (!(denseIdx < index.aliveCount) || index.dense[denseIdx] !== entity)
    return destroyCascade(ctx, entity);
  const archetype = getArchetype(ctx.archetypes, entity);
  const slot = offset << 2;
  const instances = archetype.instances;
  const words = getRemovalWords(ctx);
  // Somebody follows the loss of a trait the entity holds. A word nobody follows is not read.
  for (let i = 0; i < words.length; i += 4) {
    const loud = words[i + 1];
    if (loud !== 0 && (ctx.entityMasks[words[i]][pageId][slot] & loud) !== 0) {
      return destroyCascade(ctx, entity);
    }
  }
  if (!isArchetypeQuiet(archetype)) {
    // Unwatched readers can still hold the entity in their exposed batches.
    const slots = trackingReaderSlots(archetype);
    if (slots === null) {
      if (destroyWatched(ctx, entity, archetype, pageId, slot)) return;
    } else {
      for (let i = 0; i < slots.length; i += 2) {
        evictEntityFromQuery(instances[slots[i]].trackingQueries[slots[i + 1]], entity);
      }
    }
  }
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  if (words.length !== 0) dropQuietMembership(ctx, entity, pageId, slot);
  releaseRow(ctx.archetypes, archetype, eid);
  freeEntityAt(index, entity, denseIdx);
}

/**
 * Destroys an entity whose archetype somebody follows, once the caller has found no reason for
 * the cascade in the entity itself, and says whether it did. When watched queries are all that
 * follow the archetype and none of them holds its entities, nobody is told and the caller goes
 * on. When something else follows it, or the entity holds a trait by entity id, the entity leaves
 * by the cascade. Otherwise its archetype names the queries it is in. They are told as the cascade
 * tells them: the entity is in no query and its row can still be read. A subscriber that throws
 * leaves the entity destroyed.
 */
function destroyWatched(
  ctx: WorldContext,
  entity: Entity,
  archetype: Archetype,
  pageId: number,
  slot: number
): boolean {
  const watchers = getWatchers(archetype, archetype.words);
  if (watchers !== null && watchers.length === 0) return false;
  const words = ctx.removalWords;
  let sparse = 0;
  for (let i = 0; i < words.length; i += 4) sparse |= ctx.entityMasks[words[i]][pageId][slot];
  if (watchers === null || sparse !== 0) {
    destroyCascade(ctx, entity);
    return true;
  }
  const graph = ctx.archetypes;
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  ctx.destroying = entity;
  holdDyingRow(graph, entity, archetype);
  try {
    tellWatchers(ctx, entity, instances, watchers, false);
  } finally {
    ctx.destroying = undefined;
    releaseDyingRow(graph, entity);
    freeEntity(ctx.entityIndex, entity);
    // A subscriber can start to follow the entity it was told of, as a target or by its id.
    if (hasOwnSubscribers(ctx, getEntityId(entity))) clearEntitySubscriptions(ctx, entity);
    forgetEntity(ctx, entity, instances, 0);
  }
  return true;
}

/**
 * Destroys the entity and everything its relations cascade to. A source is destroyed before its
 * target, so its hooks never see a pair that points at a dead entity. Each entity notifies,
 * writes then reconciles. The notify phase covers every trait it holds before the first one leaves,
 * so each hook sees the entity whole. Same-world destroys from hooks are deferred, so each world
 * walks one cascade at a time even when hooks enter another world. The loop body is written in
 * place on purpose. It keeps this function above the 460 bytes TurboFan inlines, so it compiles
 * on its own and trait removal gets an inlining budget that the caller's loop does not share.
 */
function destroyCascade(ctx: WorldContext, root: Entity) {
  const entityQueue = ctx.destroyQueue;
  // Retain the snapshot if an exit hook throws after the row has started leaving.
  let leaving: TraitInstance[] | undefined;
  let count = 0;

  try {
    for (let entity: Entity | undefined = root; entity !== undefined; entity = entityQueue.pop()) {
      // A cycle or shared descendant can enqueue a handle more than once.
      if (!isEntityAlive(ctx.entityIndex, entity)) continue;
      const eid = getEntityId(entity);

      // Only an id something has pointed at has sources to release. Sources that die with the
      // entity go first, so it waits on the stack under them.
      const flags = ctx.entityFlags[eid >>> 10];
      if (
        flags !== undefined &&
        flags[eid & 1023] !== 0 &&
        releaseDependents(ctx, entity, eid, entityQueue, flags)
      )
        continue;
      ctx.destroying = entity;

      if (ctx.entityDestroySubscriptions.size > 0 && entity !== ctx.worldEntity) {
        emitEntityDestroy(ctx, entity);
      }
      const archetype = getArchetype(ctx.archetypes, entity);
      count = listDyingTraits(ctx, archetype, eid);
      const table = archetype.instances;
      const dying = count === table.length ? table : ctx.dyingTraits;
      if (joinRemovalWords(ctx, 3) !== 0) {
        for (let i = 0; i < count; i++) {
          const instance = dying[i];
          if (instance.removeHook.count !== 0) emitHeldRemoval(entity, instance);
        }
      }
      // The row stays readable by exit hooks, but walks step around it.
      holdDyingRow(ctx.archetypes, entity, archetype);
      leaving = dying;
      if (ctx.dyingNeedsBatch) {
        if (ctx.dyingOwnsTargets) queueOwnedTargets(ctx, entity, dying, count);
        removeMixedTraits(ctx, entity, dying, count);
      } else removeDyingTraits(ctx, entity, dying, count);
      releaseDyingRow(ctx.archetypes, entity);
      freeEntity(ctx.entityIndex, entity);

      if (hasOwnSubscribers(ctx, getEntityId(entity))) clearEntitySubscriptions(ctx, entity);

      forgetEntity(ctx, entity, dying, count);
      leaving = undefined;
    }
  } finally {
    const entity = ctx.destroying;
    ctx.destroying = undefined;
    if (leaving !== undefined) releaseDyingEntity(ctx, entity!, leaving, count);
    // Only a throw leaves entries behind. Trimming the length reallocates, so do it only then.
    if (entityQueue.length !== 0) {
      for (let i = 0; i < entityQueue.length; i++) {
        const id = getEntityId(entityQueue[i]);
        const flags = ctx.entityFlags[id >>> 10];
        if (flags !== undefined) flags[id & 1023] &= ~AWAITING_BIT;
      }
      entityQueue.length = 0;
    }
  }
}

/**
 * The membership snapshot for query exits also identifies the ordered list and its flags.
 * Consecutive entities with the same traits can share all three, but each gets its own exits.
 */
function listDyingTraits(ctx: WorldContext, archetype: Archetype, eid: number): number {
  const words = archetype.words;
  const page = eid >>> 10;
  const slot = (eid & 1023) << 2;
  const held = ctx.dyingHeld;
  ctx.destroyId++;
  let reuse = ctx.dyingCount !== 0;
  let sparse = 0;
  for (let g = 0; g < ctx.entityMasks.length; g++) {
    const bits = ctx.entityMasks[g][page][slot];
    const word = bits | (g < words.length ? words[g] : 0);
    sparse |= bits;
    if (held[g] !== word) {
      held[g] = word;
      reuse = false;
    }
  }
  if (reuse) return ctx.dyingCount;
  ctx.dyingNeedsBatch = false;
  ctx.dyingOwnsTargets = false;
  ctx.dyingCount = sparse === 0 ? 0 : orderDyingTraits(ctx, archetype);
  return ctx.dyingCount || archetype.instances.length;
}

/** Merge the sparse traits in the snapshot with the table's ordered traits. */
function orderDyingTraits(ctx: WorldContext, archetype: Archetype): number {
  const table = archetype.instances;
  const words = archetype.words;
  const dying = ctx.dyingTraits;
  let count = 0;
  let column = 0;
  for (let g = 0; g < ctx.dyingHeld.length; g++) {
    let bits = ctx.dyingHeld[g] & ~(g < words.length ? words[g] : 0);
    if (bits === 0) continue;
    const traits = ctx.traitsByBit[g];
    for (; bits !== 0; bits &= bits - 1) {
      const instance = traits[31 - Math.clz32(bits & -bits)];
      const context = instance.context;
      if (context.kind !== 'trait') {
        ctx.dyingNeedsBatch = true;
        if (context.relation?.[$internal].autoDestroy === 'target') ctx.dyingOwnsTargets = true;
      }
      // Copy only the table traits that precede this one. Sparse bits can arrive out of order.
      while (column < table.length && table[column].trait.id < instance.trait.id) {
        dying[count++] = table[column++];
      }
      insertTrait(dying, instance, count++);
    }
  }
  while (column < table.length) dying[count++] = table[column++];
  return count;
}

/** An exit hook threw. Finish releasing the entity without running more hooks. */
function releaseDyingEntity(
  ctx: WorldContext,
  entity: Entity,
  dying: TraitInstance[],
  count: number
) {
  const eid = getEntityId(entity);
  releaseDyingRow(ctx.archetypes, entity);
  const page = eid >>> 10;
  const slot = (eid & 1023) << 2;
  for (let i = 0; i < count; i++) {
    const instance = dying[i];
    // A sparse record still held needs its value released.
    if (instance.splits) instance.version++;
    else if ((instance.masks[page][slot] & instance.bitflag) !== 0) {
      const remove = instance.context.remove;
      if (remove !== noop) remove(eid, instance.store);
      clearDyingTraitMembership(ctx, entity, instance);
    }
    const queries = instance.queries;
    for (let q = 0; q < queries.length; q++) evictEntityFromQuery(queries[q], entity);
  }
  const traitless = ctx.notQueries;
  for (let i = 0; i < traitless.length; i++) evictEntityFromQuery(traitless[i], entity);
  freeEntity(ctx.entityIndex, entity);
  if (hasOwnSubscribers(ctx, getEntityId(entity))) clearEntitySubscriptions(ctx, entity);
  forgetEntity(ctx, entity, dying, count);
}

function emitEntityDestroy(ctx: WorldContext, entity: Entity) {
  for (const sub of ctx.entityDestroySubscriptions) sub(entity);
}

/**
 * Reconcile in definition order and publish the exits together. A state and its marker
 * leave atomically, and no exit hook can interrupt the release of a relation or key.
 */
function removeMixedTraits(ctx: WorldContext, entity: Entity, dying: TraitInstance[], count: number) {
  const batch = ctx.writeBatch;
  const start = batch.hookCount;
  try {
    batchQueryUpdates(ctx, entity, removeDyingTraits, dying, count);
    if (batch.hookCount !== start) runHeldHooks(ctx, entity, batch.hooks, start, batch.hookCount);
  } finally {
    while (batch.hookCount > start) batch.hooks[--batch.hookCount] = undefined;
  }
}

function removeDyingTraits(ctx: WorldContext, entity: Entity, dying: TraitInstance[], count: number) {
  const eid = getEntityId(entity);
  for (let i = 0; i < count; i++) {
    const instance = dying[i];
    const context = instance.context;
    if (context.kind === 'trait') {
      if (context.remove !== noop) context.remove(eid, instance.store);
      clearDyingTraitMembership(ctx, entity, instance);
    } else if (context.kind === 'machine') {
      // The state precedes the marker. Each has its own position in the exit order.
      if (instance.machine === undefined) removeDyingState(ctx, entity, instance);
    } else {
      if (context.kind === 'identifier') removeDyingIdentifier(ctx, entity, instance);
      else removeDyingPairs(ctx, entity, instance);
      continue;
    }
    if (
      instance.queries.length !== 0 ||
      instance.trackingQueries.length !== 0 ||
      instance.anchorRelations.length !== 0
    ) {
      reconcileDyingTraitQueries(ctx, entity, instance, undefined);
    }
  }
  if (ctx.notQueries.length !== 0) exitTraitlessQueries(ctx, entity);
}

/**
 * A destroyed entity leaves the batches of the tracking queries on what it held, without a second
 * removal event, and the queries and subscribers that name it as a target go.
 */
function forgetEntity(ctx: WorldContext, entity: Entity, dying: TraitInstance[], count: number) {
  for (let i = 0; i < count; i++) {
    const queries = dying[i].trackingQueries;
    for (let q = 0; q < queries.length; q++) evictEntityFromQuery(queries[q], entity);
  }
  const eid = getEntityId(entity);
  const targetQueries = ctx.targetQueries[eid >>> 10]?.[eid & 1023];
  if (targetQueries) dropTargetQueries(ctx, targetQueries, entity);
  dropTargetSubscriptions(ctx, entity);
}
