import { deferCommand, settleWorld } from '../command/buffer';
import { needsNotification } from '../command/settled';
import { $internal } from '../internal';
import { clearQueryResults, detachWalkedSet } from '../query/membership';
import type { QueryInstance, QuerySubscriptions } from '../query/types';
import { noop } from '../storage/accessors';
import { EMPTY_MASK_PAGE, REMOVED_WORD } from '../trait/mask-table';
import type { WorldContext } from '../world/types';
import { applyDestroyEntity } from './destroy';
import { freeEntity, isEntityAlive } from './entity-index';
import { getEntityId } from './handle';
import type { Entity } from './types';

/** An immediate batch can borrow the view until a hook or defer scope requires a snapshot. */
export function destroyEntities(ctx: WorldContext, entities: readonly Entity[]) {
  if (entities.length === 0) return;
  // A settled listener needs the first ordinary removal to queue its notification.
  if (ctx.deferDepth === 0 && ctx.settledCallbacks === undefined && tryDestroyBatch(ctx, entities, 0))
    return;
  if (entities.length === 1) deferCommand(ctx, applyDestroyEntity, entities[0], undefined, undefined);
  else deferCommand(ctx, applyDestroyEntities, ctx.worldEntity!, entities.slice(), undefined);
  if (ctx.deferDepth === 0) settleWorld(ctx);
}

/**
 * The destroy of a list as a command. It keeps its own snapshot and names the world entity, which
 * lives as long as the world. The entities are destroyed in order, and the batch takes over where
 * it can. One that throws does not stop the rest and the first error is rethrown at the end.
 */
function applyDestroyEntities(ctx: WorldContext, _world: Entity, entities: Entity[]) {
  let failure: { error: unknown } | undefined;
  // Let the first destroy schedule settled listeners in their normal order.
  const batchStart = ctx.settledCallbacks === undefined ? 0 : 1;
  for (let i = 0; i < entities.length; i++) {
    if (i === batchStart && tryDestroyBatch(ctx, entities, i)) break;
    try {
      applyDestroyEntity(ctx, entities[i]);
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}

/** Check for observable removals and trait-owned cleanup, which includes releasing references. */
export function canBatchDestroy(ctx: WorldContext): boolean {
  if (
    ctx.entitySubscribedInstances.size !== 0 ||
    (ctx.entityDestroySubscriptions.size !== 0 && needsNotification(ctx.entityDestroySubscriptions))
  ) {
    return false;
  }
  for (const query of ctx.queriesHashMap.values()) {
    if (
      query.isTracking ||
      (ctx.relations.length !== 0 && observesEach(query.addSubscriptions)) ||
      observesEach(query.removeSubscriptions)
    ) {
      return false;
    }
  }
  for (const trait of ctx.traits) {
    const definition = trait[$internal];
    const hook = ctx.traitInstances[trait.id]!.removeHook;
    if (hook.count !== 0 && needsNotification(hook.all)) return false;
    if (definition.kind === 'relation') {
      if (definition.type !== 'tag') return false;
    } else if (definition.kind !== 'trait' || definition.remove !== noop) return false;
  }
  return true;
}

/** A dependent query follows every event. A subscriber does unless it is already pending. */
function observesEach(subs: QuerySubscriptions | null): boolean {
  if (subs === null) return false;
  return !!subs.dependents?.length || needsNotification(subs.keys());
}

/** Clear plain membership by mask word while keeping destroy order. */
function tryDestroyBatch(ctx: WorldContext, entities: readonly Entity[], start: number): boolean {
  // A partial batch must preserve relation edges. Small batches cost less to destroy directly.
  if (
    ctx.relations.length !== 0 ||
    entities.length - start < ctx.traits.size + ctx.queriesHashMap.size ||
    !canBatchDestroy(ctx)
  )
    return false;

  for (let first = start; first < entities.length;) {
    let end = first;
    while (end < entities.length && isEntityAlive(ctx.entityIndex, entities[end])) end++;
    if (first !== end) destroyLiveRange(ctx, entities, first, end);
    first = end + 1;
  }
  removeBatchFromQueries(ctx, entities, start);
  return true;
}

/** Query handles are unique. Between stale handles each mask group can visit the same live range. */
function destroyLiveRange(
  ctx: WorldContext,
  entities: readonly Entity[],
  start: number,
  end: number
) {
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < entityMasks.length; g++) {
    const pages = entityMasks[g];
    let changed = 0;
    for (let i = start; i < end; i++) {
      const eid = getEntityId(entities[i]);
      const page = pages[eid >>> 10];
      if (page === EMPTY_MASK_PAGE) continue;
      const slot = (eid & 1023) << 2;
      // No tracking query exists here, so the lost word has no batch to find and is cleared too.
      const word = page[slot];
      page[slot + REMOVED_WORD] = 0;
      if (word === 0) continue;
      changed |= word;
      page[slot] = 0;
    }
    // No callback can observe the batch between trait revisions.
    if (changed !== 0) {
      const traitsByBit = ctx.traitsByBit[g];
      do {
        traitsByBit[31 - Math.clz32(changed & -changed)].version++;
        changed &= changed - 1;
      } while (changed !== 0);
    }
  }
  const index = ctx.entityIndex;
  for (let i = start; i < end; i++) freeEntity(index, entities[i]);
}

/** Use the shorter sequence to find removals and preserve swap-removal order in each query. */
function removeBatchFromQueries(ctx: WorldContext, entities: readonly Entity[], start: number) {
  let removed: Entity[] | undefined;
  const index = ctx.entityIndex;
  const alive = index.aliveCount;
  const count = entities.length - start;
  for (const query of ctx.queriesHashMap.values()) {
    const members = query.entities;
    const before = members.length;
    if (before === 0) continue;
    // Clearing a borrowed source leaves its backing array intact for the other queries.
    if ((members.dense as Entity[]) === entities) {
      clearQueryResults(query);
      continue;
    }
    if (alive < before && alive < count) {
      let survivor: Entity | undefined;
      let i = 0;
      for (; i < alive; i++) {
        const live = index.dense[i];
        if (!members.has(live)) continue;
        if (survivor !== undefined) break;
        survivor = live;
      }
      if (i === alive) {
        keepSurvivor(query, survivor);
        continue;
      }
    }
    // A small result can order its own removals. For a dense overlap, replaying the batch is cheaper.
    if (before < count && before * Math.log2(before) < count) {
      let survivor: Entity | undefined;
      for (let i = 0; i < before; i++) {
        const entity = members.dense[i] as Entity;
        if (isEntityAlive(ctx.entityIndex, entity)) survivor = entity;
        else (removed ??= []).push(entity);
      }
      if (!removed?.length) continue;
      if (removed.length >= before - 1) {
        keepSurvivor(query, survivor);
        removed.length = 0;
        continue;
      }
      if (query.readers !== 0) detachWalkedSet(query);
      if (removed.length > 1) {
        // Each freed id took the last alive slot, so destroy order is descending dense order.
        const sparse = index.sparse;
        removed.sort((a, b) => sparse[getEntityId(b)] - sparse[getEntityId(a)]);
      }
      for (const entity of removed) members.remove(entity);
      removed.length = 0;
    } else {
      if (query.readers !== 0) detachWalkedSet(query);
      for (let i = start; i < entities.length; i++) members.remove(entities[i]);
    }
    if (members.length !== before) query.version++;
  }
}

/** Empty and singleton sets have only one possible order. */
function keepSurvivor(query: QueryInstance, survivor: Entity | undefined) {
  clearQueryResults(query);
  if (survivor !== undefined) query.entities.add(survivor);
}
