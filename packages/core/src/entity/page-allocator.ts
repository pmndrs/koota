import type { WorldContext } from '../world/types';
import { getEntityId, MAX_PAGES, PAGE_SIZE } from './handle';
import type { Entity, PageAllocator } from './types';

/** A world passes a table of its own. Worlds that share an allocator share the table. */
export function createPageAllocator(pageOwners: (WorldContext | null)[]): PageAllocator {
  return { generations: [], sparse: [], freePages: [], pageOwners };
}

/** The allocator of a destroyed world. It hands out no page, so nothing can be spawned there. */
export const closedAllocator = /* @__PURE__ */ createPageAllocator([]);

export function leasePage(allocator: PageAllocator, owner: WorldContext): number {
  if (allocator === closedAllocator) {
    throw new Error('Koota: The world was destroyed and cannot spawn entities.');
  }
  // No id of the page is handed out yet, so each gets a position past the end of any dense list,
  // which every liveness test rejects. That also drops the positions an earlier owner left.
  const sparse = allocator.sparse;
  let pageId = allocator.freePages.pop();
  if (pageId === undefined) {
    pageId = allocator.generations.length;
    if (pageId === MAX_PAGES) {
      throw new Error(
        `Koota: All ${MAX_PAGES} entity pages are in use. Cannot allocate more entities.`
      );
    }
    allocator.generations.push(new Uint8Array(PAGE_SIZE));
    // Pages are created in order, so pushing keeps the list packed.
    for (let i = 0; i < PAGE_SIZE; i++) sparse.push(0x3fffffff);
  } else {
    sparse.fill(0x3fffffff, pageId * PAGE_SIZE, (pageId + 1) * PAGE_SIZE);
  }
  allocator.pageOwners[pageId] = owner;
  return pageId;
}

/** Makes free pages until the allocator has made `count` of them. */
function makePages(allocator: PageAllocator, count: number) {
  while (allocator.generations.length < count) {
    allocator.freePages.push(allocator.generations.length);
    allocator.generations.push(new Uint8Array(PAGE_SIZE));
    for (let i = 0; i < PAGE_SIZE; i++) allocator.sparse.push(0x3fffffff);
  }
}

/**
 * Leases one given page for a world that is loaded from a save, which has to hold the ids it held.
 * A page the allocator never made is made, along with the free pages before it.
 */
export function leasePageAt(allocator: PageAllocator, owner: WorldContext, pageId: number) {
  makePages(allocator, pageId + 1);
  const free = allocator.freePages.indexOf(pageId);
  if (free === -1) {
    throw new Error('Koota: [LOAD_PAGES] Another world holds an entity page of the saved world.');
  }
  allocator.freePages.splice(free, 1);
  allocator.sparse.fill(0x3fffffff, pageId * PAGE_SIZE, (pageId + 1) * PAGE_SIZE);
  allocator.pageOwners[pageId] = owner;
}

/**
 * Puts the free pages back as a save had them, so the pages a world leases next and the handles
 * it gives out there are the ones it would have had. `pages` is the saved free list, `generations`
 * the generations of each and `count` how many pages the allocator had made. A page made since
 * then is free again as a page never made, and those are leased lowest first after the saved ones.
 */
export function writeFreePages(
  allocator: PageAllocator,
  pages: readonly number[],
  generations: readonly ArrayLike<number>[],
  count: number
) {
  makePages(allocator, count);
  const free = allocator.freePages;
  const saved = new Set(pages);
  const others = free.filter((page) => !saved.has(page)).sort((a, b) => b - a);
  for (const page of others) if (page >= count) allocator.generations[page].fill(0);
  free.length = 0;
  for (const page of others) free.push(page);
  for (let i = 0; i < pages.length; i++) {
    // A saved free page another world holds now is not free to give.
    if (allocator.pageOwners[pages[i]] != null) continue;
    allocator.generations[pages[i]].set(generations[i]);
    free.push(pages[i]);
  }
}

/** Advance four byte generations per word. Masking their high bits prevents carries between ids. */
export function releasePage(allocator: PageAllocator, pageId: number): void {
  const words = new Uint32Array(allocator.generations[pageId].buffer);
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    words[i] = ((word & 0x7f7f7f7f) + 0x01010101) ^ (word & 0x80808080);
  }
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
