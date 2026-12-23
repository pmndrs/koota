import type { WorldContext } from '../world/types';
import { GENERATION_MASK, getEntityGeneration, getEntityId } from './handle';
import { leasePage, leasePageAt, releasePage } from './page-allocator';
import type { Entity, EntityIndex, PageAllocator } from './types';

export const createEntityIndex = (
  allocator: PageAllocator,
  owner: WorldContext,
  initPage: EntityIndex['initPage'],
  onDouble: EntityIndex['onDouble']
): EntityIndex => ({
  aliveCount: 0,
  allocatedCount: 0,
  dense: [],
  sparse: allocator.sparse,
  ownedPages: [],
  allocator,
  owner,
  initPage,
  onDouble,
});

/** Each fresh id appends one dense slot. Recycling a slot leaves the page offset unchanged. */
function allocateFreshEntity(index: EntityIndex): Entity {
  const dense = index.dense;
  const len = dense.length;
  const offset = len & 1023;
  if (offset === 0) leaseNextPage(index);
  if ((len & (len - 1)) === 0 && len >= 64) index.onDouble(index.owner);
  const ownedPages = index.ownedPages;
  const pageId = ownedPages[ownedPages.length - 1];
  const entityId = (pageId << 10) | offset;
  const entity = ((index.allocator.generations[pageId][offset] << 24) | entityId) as Entity;
  index.sparse[entityId] = len;
  dense.push(entity);
  return entity;
}

/** Claim a handle without adding a row or changing the live prefix. */
export function reserveEntity(index: EntityIndex): Entity {
  const slot = index.allocatedCount;
  const entity = slot === index.dense.length ? allocateFreshEntity(index) : index.dense[slot];
  index.allocatedCount = slot + 1;
  return entity;
}

/** A destroy earlier in the log may have moved this reservation. */
export function activateEntity(index: EntityIndex, entity: Entity) {
  const first = index.aliveCount++;
  if (index.dense[first] !== entity) moveReservation(index, entity, first);
}

function moveReservation(index: EntityIndex, entity: Entity, first: number) {
  const slot = index.sparse[getEntityId(entity)];
  const other = index.dense[first];
  index.dense[slot] = other;
  index.sparse[getEntityId(other)] = slot;
  index.dense[first] = entity;
  index.sparse[getEntityId(entity)] = first;
}

/** Runs once per page of ids, so it stays out of the spawn path. */
function leaseNextPage(index: EntityIndex) {
  const pid = leasePage(index.allocator, index.owner);
  index.initPage(index.owner, pid);
  index.ownedPages.push(pid);
}

/** Swap the entity out of the alive entities and leave the id's next handle in its place. */
export function freeEntity(index: EntityIndex, entity: Entity): void {
  const entityId = getEntityId(entity);
  const sparse = index.sparse;
  const denseIdx = sparse[entityId];
  const alive = index.aliveCount;
  if (denseIdx === undefined || denseIdx >= alive) return;
  const lastIdx = alive - 1;
  index.aliveCount = lastIdx;
  const dense = index.dense;
  const lastEntity = dense[lastIdx];
  sparse[getEntityId(lastEntity)] = denseIdx;
  dense[denseIdx] = lastEntity;

  // Keep reservations contiguous when a destroy runs before a pending spawn.
  const free = --index.allocatedCount;
  if (free !== lastIdx) {
    const pending = dense[free];
    dense[lastIdx] = pending;
    sparse[getEntityId(pending)] = lastIdx;
  }
  recycleEntity(index, entity, free);
}

/** Cancel a reservation without ever exposing it in the live prefix. */
export function releaseReservation(index: EntityIndex, entity: Entity) {
  const slot = index.sparse[getEntityId(entity)];
  const last = --index.allocatedCount;
  const other = index.dense[last];
  index.dense[slot] = other;
  index.sparse[getEntityId(other)] = slot;
  recycleEntity(index, entity, last);
}

function recycleEntity(index: EntityIndex, entity: Entity, free: number) {
  const entityId = getEntityId(entity);
  const nextGen = (getEntityGeneration(entity) + 1) & GENERATION_MASK;
  index.allocator.generations[entityId >>> 10][entityId & 1023] = nextGen;
  index.sparse[entityId] = free;
  index.dense[free] = ((nextGen << 24) | entityId) as Entity;
}

/**
 * Writes the index from a saved one: every handle it held, the live ones first and then the next
 * handle of each freed id, and the generation of every id of its pages. The first `alive` handles
 * are live. The index holds no page when it is written, and leases the pages the save held.
 */
export function writeEntityIndex(
  index: EntityIndex,
  handles: readonly Entity[],
  alive: number,
  pages: readonly number[],
  generations: readonly ArrayLike<number>[]
) {
  for (let i = 0; i < pages.length; i++) {
    leasePageAt(index.allocator, index.owner, pages[i]);
    index.initPage(index.owner, pages[i]);
    index.ownedPages.push(pages[i]);
    index.allocator.generations[pages[i]].set(generations[i]);
  }
  const dense = index.dense;
  dense.length = 0;
  for (let i = 0; i < handles.length; i++) {
    dense.push(handles[i]);
    index.sparse[getEntityId(handles[i])] = i;
  }
  index.aliveCount = index.allocatedCount = alive;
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

/** Reserved handles are valid command targets but have no membership until their spawn runs. */
export const isEntityAllocated = /* @inline @pure */ (
  index: EntityIndex,
  entity: Entity
): boolean => {
  const slot = index.sparse[getEntityId(entity)];
  return slot < index.allocatedCount && index.dense[slot] === entity;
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

export /* @inline */ function assertEntityAllocated(
  ctx: WorldContext | undefined | null,
  entity: Entity
): void {
  if (ctx === undefined || ctx === null || !isEntityAllocated(ctx.entityIndex, entity)) {
    throw createEntityNotAliveError(entity);
  }
}

/**
 * The handle check for destroy and remove. A destroyed world passes, since destroying it already
 * destroyed its entities and the call then finds nothing to do. A dead entity of a live world
 * is a stale handle and still throws.
 */
export /* @inline */ function assertAllocatedOrWorldDestroyed(
  ctx: WorldContext | undefined | null,
  entity: Entity
): void {
  if (
    ctx === undefined ||
    ctx === null ||
    (!ctx.destroyed && !isEntityAllocated(ctx.entityIndex, entity))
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
