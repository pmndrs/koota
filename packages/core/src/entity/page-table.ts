import { PAGE_SIZE } from './handle';

/**
 * A table of pages by page id, filled with the empty page. Pushing keeps the elements packed,
 * which a preallocated array would not be.
 */
export function createPageTable<T>(pageLimit: number, empty: T): T[] {
  const table: T[] = [];
  growPageTable(table, pageLimit, empty);
  return table;
}

/** Extend a table with the empty page until it covers the page limit. */
export function growPageTable<T>(table: T[], pageLimit: number, empty: T) {
  for (let i = table.length; i < pageLimit; i++) table.push(empty);
}

/**
 * Puts a page into a table that holds undefined for the ids it has no page for. The table is
 * filled up to the page first. Page ids are shared by every world, so a world's first page can
 * be far from zero, and V8 looks an array up as a hash table once it is written far past its end.
 */
export function setPage<T>(table: (T | undefined)[], pageId: number, page: T): T {
  growPageTable(table, pageId, undefined);
  table[pageId] = page;
  return page;
}

/** A page of slots that hold nothing yet. It has its full length, so any slot can be written first. */
export function createSlotPage<T>(): (T | undefined)[] {
  return new Array(PAGE_SIZE).fill(undefined);
}
