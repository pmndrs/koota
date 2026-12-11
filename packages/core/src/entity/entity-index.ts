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
  dense: [],
  sparse: allocator.sparse,
  ownedPages: [],
  allocator,
  owner,
  growTables,
});

/** Each fresh id appends one dense slot. Recycling a slot leaves the page offset unchanged. */
const allocateFreshEntity = (index: EntityIndex): Entity => {
  const offset = index.dense.length & (PAGE_SIZE - 1);
  if (offset === 0) leaseNextPage(index);
  const pageId = index.ownedPages[index.ownedPages.length - 1];
  const entityId = pageId * PAGE_SIZE + offset;
  const entity = packEntity(index.allocator.generations[pageId][offset], entityId);
  index.sparse[entityId] = index.aliveCount++;
  index.dense.push(entity);
  return entity;
};

/** A freed id waits past the alive entities as its next handle, so reuse reads it back. */
export const allocateEntity = (index: EntityIndex): Entity => {
  if (index.aliveCount === index.dense.length) return allocateFreshEntity(index);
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

/** Swap the entity out of the alive entities and leave the id's next handle in its place. */
export const freeEntity = (index: EntityIndex, entity: Entity): void => {
  const entityId = getEntityId(entity);
  const denseIdx = index.sparse[entityId];
  if (denseIdx === undefined || denseIdx >= index.aliveCount) return;
  const lastIdx = --index.aliveCount;
  const lastEntity = index.dense[lastIdx];
  index.sparse[getEntityId(lastEntity)] = denseIdx;
  index.dense[denseIdx] = lastEntity;

  // The generation is stored too, so the id stays invalid for old handles if its page is leased again.
  const nextGen = (getEntityGeneration(entity) + 1) & GENERATION_MASK;
  index.allocator.generations[entityId >>> 10][entityId & 1023] = nextGen;
  index.sparse[entityId] = lastIdx;
  index.dense[lastIdx] = packEntity(nextGen, entityId);
};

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
