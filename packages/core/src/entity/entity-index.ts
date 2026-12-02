import type { WorldContext } from '../world/types';
import { GENERATION_MASK, getEntityGeneration, getEntityId, packEntity, PAGE_SIZE } from './handle';
import { leasePage, releasePage } from './page-allocator';
import type { Entity, EntityIndex, PageAllocator } from './types';

export const createEntityIndex = (
  allocator: PageAllocator,
  owner: WorldContext,
  growTables: (owner: WorldContext, pageLimit: number) => void
): EntityIndex => ({
  aliveCount: 0,
  freeCount: 0,
  dense: [],
  sparse: allocator.sparse,
  ownedPages: [],
  allocator,
  owner,
  growTables,
  keptReads: [],
});

/** Place a fresh entity at the alive boundary, moving any retained entry there to the end. */
function enterAlive(index: EntityIndex, entity: Entity, entityId: number) {
  const denseIdx = index.aliveCount;
  if (denseIdx < index.dense.length) {
    const displaced = index.dense[denseIdx];
    index.dense.push(displaced);
    index.sparse[getEntityId(displaced)] = index.dense.length - 1;
    index.dense[denseIdx] = entity;
  } else {
    index.dense.push(entity);
  }
  index.sparse[entityId] = denseIdx;
  index.aliveCount++;
}

/** Each fresh id appends one dense slot. Recycling a slot leaves the page offset unchanged. */
const allocateFreshEntity = (index: EntityIndex): Entity => {
  const offset = index.dense.length & (PAGE_SIZE - 1);
  if (offset === 0) leaseNextPage(index);
  const pageId = index.ownedPages[index.ownedPages.length - 1];
  const entityId = pageId * PAGE_SIZE + offset;
  const entity = packEntity(index.allocator.generations[pageId][offset], entityId);
  enterAlive(index, entity, entityId);
  return entity;
};

export const allocateEntity = (index: EntityIndex): Entity => {
  if (index.freeCount === 0) return allocateFreshEntity(index);
  index.freeCount--;
  return index.dense[index.aliveCount++];
};

/** Runs once per page of ids, so it stays out of the spawn path. */
function leaseNextPage(index: EntityIndex) {
  const pid = leasePage(index.allocator, index.owner);
  const owner = index.owner;
  if (pid >= owner.pageLimit) {
    owner.pageLimit = pid + 1;
    index.growTables(owner, owner.pageLimit);
  }
  index.ownedPages.push(pid);
}

/**
 * Takes a living entity out and makes its id reusable. The handle goes stale at once, since the
 * id gets its next generation here, and the slot joins the end of the reusable region.
 */
export const releaseEntity = (index: EntityIndex, entity: Entity): void => {
  const entityId = getEntityId(entity);
  const denseIdx = index.sparse[entityId];
  if (denseIdx === undefined || denseIdx >= index.aliveCount) return;
  const lastIdx = index.aliveCount - 1;
  const lastEntity = index.dense[lastIdx];
  index.sparse[getEntityId(lastEntity)] = denseIdx;
  index.dense[denseIdx] = lastEntity;
  // The last living slot becomes the first reusable one, so whatever is reusable shifts by one.
  const endIdx = lastIdx + index.freeCount;
  if (endIdx !== lastIdx) {
    const displaced = index.dense[endIdx];
    index.dense[lastIdx] = displaced;
    index.sparse[getEntityId(displaced)] = lastIdx;
  }
  const nextGen = (getEntityGeneration(entity) + 1) & GENERATION_MASK;
  index.allocator.generations[entityId >>> 10]![entityId & 1023] = nextGen;
  index.dense[endIdx] = packEntity(nextGen, entityId);
  index.sparse[entityId] = endIdx;
  index.aliveCount--;
  index.freeCount++;
};

/**
 * Takes a living entity out without making its id reusable, so a row kept for it cannot be taken
 * by a new entity. The handle goes stale at once, as with a release. It waits on the number of
 * reads given.
 */
export function keepEntity(index: EntityIndex, entity: Entity, reads: number): void {
  const entityId = getEntityId(entity);
  const denseIdx = index.sparse[entityId];
  if (denseIdx === undefined || denseIdx >= index.aliveCount) return;
  const lastIdx = index.aliveCount - 1;
  const lastEntity = index.dense[lastIdx];
  index.sparse[getEntityId(lastEntity)] = denseIdx;
  index.dense[denseIdx] = lastEntity;
  // The reusable region keeps its length by moving down one, and the kept id goes past its end.
  const endIdx = lastIdx + index.freeCount;
  if (endIdx !== lastIdx) {
    const displaced = index.dense[endIdx];
    index.dense[lastIdx] = displaced;
    index.sparse[getEntityId(displaced)] = lastIdx;
  }
  const nextGen = (getEntityGeneration(entity) + 1) & GENERATION_MASK;
  index.allocator.generations[entityId >>> 10]![entityId & 1023] = nextGen;
  index.dense[endIdx] = packEntity(nextGen, entityId);
  index.sparse[entityId] = endIdx;
  index.aliveCount--;
  (index.keptReads[entityId >>> 10] ??= new Uint8Array(1024))[entityId & 1023] = reads;
}

/** Whether a handle is that of a kept entity. A handle from before its id was kept is not. */
export /* @inline @pure */ function isKept(index: EntityIndex, entity: Entity): boolean {
  const entityId = getEntityId(entity);
  const denseIdx = index.sparse[entityId];
  if (denseIdx === undefined || denseIdx < index.aliveCount + index.freeCount) return false;
  // A kept id holds the generation after the handle it was kept with.
  return index.dense[denseIdx] === packEntity(getEntityGeneration(entity) + 1, entityId);
}

/** One read a kept entity waited on is done. Returns whether it waits on none now. */
export function readKept(index: EntityIndex, entity: Entity): boolean {
  const entityId = getEntityId(entity);
  return --index.keptReads[entityId >>> 10]![entityId & 1023] === 0;
}

/** Makes the id of a kept entity reusable. */
export function freeKeptEntity(index: EntityIndex, entity: Entity): void {
  const entityId = getEntityId(entity);
  const denseIdx = index.sparse[entityId];
  const first = index.aliveCount + index.freeCount;
  if (denseIdx === undefined || denseIdx < first) return;
  const kept = index.dense[denseIdx];
  const other = index.dense[first];
  index.dense[denseIdx] = other;
  index.sparse[getEntityId(other)] = denseIdx;
  index.dense[first] = kept;
  index.sparse[entityId] = first;
  index.freeCount++;
}

export const isEntityAlive = /* @inline @pure */ (index: EntityIndex, entity: Entity): boolean => {
  const entityId = getEntityId(entity);
  const denseIdx = index.sparse[entityId];
  // An id past the allocator's pages reads as undefined.
  if (denseIdx === undefined || denseIdx >= index.aliveCount) return false;
  // Generation check is implicit: packed entity includes gen, so strict equality
  // catches stale handles with outdated generations.
  return index.dense[denseIdx] === entity;
};

export const getAliveEntities = (index: EntityIndex): Entity[] => {
  return index.dense.slice(0, index.aliveCount);
};

/**
 * Release all pages owned by this entity index back to the allocator, last page first, so a
 * world that owns its allocator leases them again from the first page up.
 */
export function releaseOwnedPages(index: EntityIndex): void {
  for (let i = index.ownedPages.length - 1; i >= 0; i--) {
    releasePage(index.allocator, index.ownedPages[i]);
  }
  index.ownedPages.length = 0;
}

export /* @inline */ function assertEntityAlive(
  ctx: WorldContext | undefined | null,
  entity: Entity
): void {
  if (ctx === undefined || ctx === null) {
    throw createEntityNotAliveError(entity);
  }
  const index = ctx.entityIndex;
  const denseIdx = index.sparse[getEntityId(entity)];
  if (denseIdx === undefined || denseIdx >= index.aliveCount || index.dense[denseIdx] !== entity) {
    throw createEntityNotAliveError(entity);
  }
}

/**
 * The alive check for destroy and remove. A destroyed world passes, since destroying it already
 * destroyed its entities and the call then finds nothing to do. A dead entity of a live world
 * is a stale handle and still throws.
 */
export /* @inline */ function assertAliveOrWorldDestroyed(
  ctx: WorldContext | undefined | null,
  entity: Entity
): void {
  if (ctx === undefined || ctx === null) {
    throw createEntityNotAliveError(entity);
  }
  const index = ctx.entityIndex;
  const denseIdx = index.sparse[getEntityId(entity)];
  if (
    (denseIdx === undefined || denseIdx >= index.aliveCount || index.dense[denseIdx] !== entity) &&
    !ctx.destroyed
  ) {
    throw createEntityNotAliveError(entity);
  }
}

// Variable bindings let the inlining plugin retain these cold dependencies.
export const createEntityNotAliveError = (entity: Entity): Error => {
  return new Error(
    `Koota: [ENTITY_ALIVE] The entity does not exist. It may have been destroyed. Entity ${entity}.`
  );
};
