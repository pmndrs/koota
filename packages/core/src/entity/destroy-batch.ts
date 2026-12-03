import { deferCommand, settleWorld } from '../command/buffer';
import { needsNotification } from '../command/settled';
import { $internal } from '../internal';
import { detachWalkedSet } from '../query/membership';
import type { QueryInstance, QuerySubscriptions } from '../query/types';
import { noop } from '../storage/accessors';
import { DESTROYED_WORD, REMOVED_WORD } from '../trait/mask-table';
import type { WorldContext } from '../world/types';
import { applyDestroyEntity, retainDestroyedEntity } from './entity';
import { freeEntity, isEntityAlive } from './entity-index';
import { getEntityId } from './handle';
import type { Entity } from './types';

/** Queue the current handles in view order before any destroy can change the result. */
export function destroyEntities(ctx: WorldContext, entities: readonly Entity[]) {
  if (entities.length === 0) return;
  deferCommand(ctx, applyDestroyEntity, entities.slice(), undefined, undefined);
  if (ctx.deferDepth === 0) settleWorld(ctx);
}

/** Check for observable removals, trait-owned cleanup and eviction of borrowed references. */
export function canBatchDestroy(ctx: WorldContext, count: number): boolean {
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
  const evicts = count + ctx.tombstones.ids.length > ctx.retain;
  for (const trait of ctx.traits) {
    const definition = trait[$internal];
    const subscribers = ctx.traitInstances[trait.id]!.removeSubscriptions;
    if (subscribers.count !== 0 && needsNotification(subscribers.all)) return false;
    if (definition.kind === 'relation') {
      if (definition.type !== 'tag') return false;
    } else if (definition.kind !== 'trait' || definition.remove !== noop) return false;
    // Eviction clears reference slots even in stores a caller still holds.
    if (evicts && definition.clear !== undefined) return false;
  }
  return true;
}

/** A dependent query follows every event. A subscriber does unless it is already pending. */
function observesEach(subs: QuerySubscriptions | null): boolean {
  if (subs === null) return false;
  return !!subs.dependents?.length || needsNotification(subs.keys());
}

/** Clear plain membership by mask word while keeping destroy order and normal retention. */
export function tryDestroyBatch(
  ctx: WorldContext,
  entities: readonly Entity[],
  start: number
): boolean {
  // A partial batch must preserve relation edges. Small batches cost less to destroy directly.
  if (
    ctx.relations.length !== 0 ||
    entities.length - start < ctx.traits.size + ctx.queriesHashMap.size ||
    !canBatchDestroy(ctx, entities.length - start)
  )
    return false;

  // Mark each affected trait revision once. No callback can observe intermediate revisions.
  const changed: number[] = new Array(ctx.entityMasks.length).fill(0);
  for (let i = start; i < entities.length; i++) {
    const entity = entities[i];
    if (!isEntityAlive(ctx.entityIndex, entity)) continue;
    const eid = getEntityId(entity);
    const pageId = eid >>> 10;
    const slot = (eid & 1023) << 2;
    for (let g = 0; g < changed.length; g++) {
      const page = ctx.entityMasks[g][pageId];
      const word = page[slot];
      if (word === 0) continue;
      changed[g] |= word;
      page[slot + REMOVED_WORD] |= word;
      page[slot + DESTROYED_WORD] |= word;
      page[slot] = 0;
    }
    freeEntity(ctx.entityIndex, entity);
    retainDestroyedEntity(ctx, entity);
  }
  for (let g = 0; g < changed.length; g++) {
    for (let word = changed[g]; word !== 0; word &= word - 1) {
      ctx.traitsByBit[g][31 - Math.clz32(word & -word)].version++;
    }
  }
  removeBatchFromQueries(ctx, entities, start);
  return true;
}

/** Use the shorter sequence to find removals and preserve swap-removal order in each query. */
function removeBatchFromQueries(ctx: WorldContext, entities: readonly Entity[], start: number) {
  let order: number[] | undefined;
  let removed: Entity[] | undefined;
  const index = ctx.entityIndex;
  const alive = index.aliveCount;
  const count = entities.length - start;
  for (const query of ctx.queriesHashMap.values()) {
    const members = query.entities;
    const before = members.length;
    if (before === 0) continue;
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
        // With no reusable slots, freeEntity placed the handles in descending dense order.
        // Eviction can move those slots, so index the captured order once for all sparse queries.
        if (index.freeCount !== 0 && order === undefined) {
          order = new Array<number>(count);
          for (let i = start; i < entities.length; i++) {
            const slot = index.sparse[getEntityId(entities[i])] - alive;
            if (slot >= 0) order[slot] = i;
          }
        }
        removed.sort((a, b) => {
          const left = index.sparse[getEntityId(a)] - alive;
          const right = index.sparse[getEntityId(b)] - alive;
          return order === undefined ? right - left : order[left] - order[right];
        });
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
  if (query.readers !== 0) detachWalkedSet(query);
  query.entities.clear();
  if (survivor !== undefined) query.entities.add(survivor);
  query.version++;
}
