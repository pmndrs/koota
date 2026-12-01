import type { WorldContext } from '../world/types';
import { getEntityId, MAX_PAGES, PAGE_SIZE } from './handle';
import type { Entity, PageAllocator } from './types';

/** A world passes a table of its own. Worlds that share an allocator share the table. */
export function createPageAllocator(pageOwners: (WorldContext | null)[]): PageAllocator {
  return { generations: [], sparse: [], freePages: [], pageCursor: 0, pageOwners };
}

/** The allocator of a destroyed world. It hands out no page, so nothing can be spawned there. */
export const closedAllocator: PageAllocator = {
  generations: [],
  sparse: [],
  freePages: [],
  pageCursor: MAX_PAGES,
  pageOwners: [],
};

export function leasePage(allocator: PageAllocator, owner: WorldContext): number {
  let pageId: number;

  if (allocator.freePages.length > 0) {
    pageId = allocator.freePages.pop()!;
  } else if (allocator.pageCursor < MAX_PAGES) {
    pageId = allocator.pageCursor++;
  } else {
    throw new Error(
      allocator === closedAllocator
        ? 'Koota: The world was destroyed and cannot spawn entities.'
        : `Koota: All ${MAX_PAGES} entity pages are in use. Cannot allocate more entities.`
    );
  }

  allocator.pageOwners[pageId] = owner;
  // No id of the page is handed out yet, so each gets a position past the end of any dense list,
  // which every liveness test rejects. That also drops the positions an earlier owner left.
  const sparse = allocator.sparse;
  if (!allocator.generations[pageId]) {
    allocator.generations[pageId] = new Uint8Array(PAGE_SIZE);
    // Pages are created in order, so pushing keeps the list packed.
    for (let i = 0; i < PAGE_SIZE; i++) sparse.push(0x3fffffff);
  } else {
    sparse.fill(0x3fffffff, pageId * PAGE_SIZE, (pageId + 1) * PAGE_SIZE);
  }
  return pageId;
}

/** Invalidate every handle before the page can be leased again. */
export function releasePage(allocator: PageAllocator, pageId: number): void {
  const generations = allocator.generations[pageId]!;
  for (let offset = 0; offset < PAGE_SIZE; offset++) generations[offset]++;
  allocator.pageOwners[pageId] = null;
  allocator.freePages.push(pageId);
}

/**
 * An entity method can find its world through the page that holds its id. The table holds
 * shared worlds until they are destroyed. Isolated worlds own their pages separately.
 */
export const sharedPageOwners: (WorldContext | null)[] = [];
export const sharedAllocator = /* @__PURE__ */ createPageAllocator(sharedPageOwners);

/** The world that owns a live entity of a world with entity methods. */
export /* @inline @pure */ function getEntityContext(entity: Entity): WorldContext {
  return sharedPageOwners[getEntityId(entity) >>> 10]!;
}
