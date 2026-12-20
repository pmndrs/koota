import { PAGE_SIZE } from '../entity/handle';
import { sharedAllocator } from '../entity/page-allocator';
import { growPageTable } from '../entity/page-table';
import { $internal } from '../internal';
import type { WorldContext } from '../world/types';
import type { Trait, TraitInstanceArray } from './types';

/**
 * The layout of ctx.entityMasks. Four words per entity. The first holds the traits stored by
 * entity id that the entity holds, since a table trait is recorded by the entity's row. The
 * other three are spare, kept so a slot is found by a shift. Entity slots are shift-indexed as
 * (eid & 1023) << 2. A word covers 31 traits, one mask generation.
 *
 * A bit is an address. Whoever registers a trait first decides it, and that can be a reader, so
 * nothing an app can observe follows the order of bits. Work it can observe goes through traits
 * in the order they were defined, as the traits of an archetype and the relations of a world are.
 *
 * Worlds with entity methods share one table per generation and one slot per trait. A page of
 * ids has one owner, so an entity method can read the trait's bit directly. Isolated worlds
 * assign slots in local registration order and keep their own tables.
 */
const MASK_STRIDE = 4;

/** Shared sentinel for unallocated mask pages. Always reads as 0. Never write to it directly. */
export const EMPTY_MASK_PAGE: Uint32Array = new Uint32Array(PAGE_SIZE * MASK_STRIDE);

/** The mask tables of the worlds that share entity ids, by generation. */
export const sharedMaskTables: Uint32Array[][] = [];

/**
 * The table of a trait no shared world has registered. Every page in it is the empty one. It also
 * records how many pages the shared tables cover.
 */
export const sharedEmptyMaskTable: Uint32Array[] = [];

/**
 * Held by the trait definition. Only worlds with entity methods count as users. An entity method
 * looks for the trait in an entity's row only while some user keeps the trait in tables.
 */
export type SharedMaskSlot = {
  slot: number;
  users: number;
  tables: number;
  table: Uint32Array[];
  bit: number;
};

let nextSlot = 0;
const freeSlots: number[] = [];

export function claimMaskSlot(mask: SharedMaskSlot): number {
  if (mask.users++ === 0) {
    const slot = freeSlots.length > 0 ? freeSlots.pop()! : nextSlot++;
    mask.slot = slot;
    mask.table = sharedMaskTables[(slot / 31) | 0] ??= sharedEmptyMaskTable.slice();
    mask.bit = 1 << (slot % 31);
  }
  return mask.slot;
}

export function releaseMaskSlots(
  traits: Set<Trait>,
  instances: TraitInstanceArray,
  lastWorld: boolean
) {
  for (const trait of traits) {
    const mask = trait[$internal].sharedMask;
    if (instances[trait.id]!.splits) mask.tables--;
    if (--mask.users !== 0) continue;
    if (!lastWorld) freeSlots.push(mask.slot);
    mask.slot = -1;
    mask.table = sharedEmptyMaskTable;
    mask.bit = 0;
  }
  // The next shared world packs its traits from slot zero and sizes the tables to its pages.
  if (lastWorld) {
    nextSlot = 0;
    freeSlots.length = 0;
    sharedMaskTables.length = 0;
    sharedEmptyMaskTable.length = 0;
  }
}

/** Extend the mask tables that this world reads when it leases another page. */
export function growMaskTables(ctx: WorldContext, pageLimit: number) {
  if (ctx.entityIndex.allocator === sharedAllocator) {
    if (pageLimit > sharedEmptyMaskTable.length) {
      growPageTable(sharedEmptyMaskTable, pageLimit, EMPTY_MASK_PAGE);
      for (const table of sharedMaskTables) growPageTable(table, pageLimit, EMPTY_MASK_PAGE);
    }
  } else {
    for (const table of ctx.entityMasks) growPageTable(table, pageLimit, EMPTY_MASK_PAGE);
  }
}

/** Materialize an entity mask page on first membership write. Returns the writable page. */
export function createMaskPage(gen: Uint32Array[], pageId: number): Uint32Array {
  const page = new Uint32Array(PAGE_SIZE * MASK_STRIDE);
  gen[pageId] = page;
  return page;
}

/** Lets go of the mask pages a world wrote for the pages of ids it owns. */
export function clearMaskPages(tables: Uint32Array[][], ownedPages: number[]) {
  for (const table of tables) {
    for (const pageId of ownedPages) table[pageId] = EMPTY_MASK_PAGE;
  }
}
