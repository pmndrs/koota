import { setPage } from '../entity/page-table';
import type { WorldContext } from '../world/types';
import { createColumn } from './columns';
import { NumericField } from './numeric';
import type { NumericColumn, Schema } from './types';

/**
 * A world keeps a trait it stores by entity id in flat columns when every field is a typed
 * number: one array for each field, read at the entity's id. The pages of the store are views of
 * those arrays, so whatever reads by page reads the same memory.
 *
 * 1. The columns are a world's own. A world makes pages only for its own entities and only while
 *    none of its walks is open, since its commands wait for them. So nothing holds a page of the
 *    columns when a new page replaces them with longer ones.
 * 2. The columns cover every page from the world's first to its last, held or not. They grow
 *    while the world holds at least half of the pages they span, which bounds them at four times
 *    the pages alone. A page that would break this is made on its own, and so is every later
 *    page outside the span. The columns stay as they are for the pages inside it.
 * 3. Whoever keeps the columns is told once, when they are replaced or no longer hold every
 *    page.
 */
export type FlatStore = {
  /** The column of each field, which is replaced when it grows. */
  columns: Record<string, NumericColumn>;
  /** Whether the columns hold every page the world has of the store. */
  whole: boolean;
  /** The pages of ids the world made in the columns. */
  pages: number[];
  /** The first page covered, the one past the last page held and how many pages have room. */
  low: number;
  high: number;
  capacity: number;
  readers: Set<FlatReader>;
};

/** What keeps flat columns. It is marked when they are no longer what the world reads. */
export type FlatReader = { moved: boolean };

type Pages = Record<string, (NumericColumn | undefined)[]>;

/** Whether flat columns can hold a schema: every field a typed number that no thread shares. */
export function isFlatSchema(schema: Schema): boolean {
  if (typeof schema === 'function') return false;
  const fields = Object.values(schema);
  return (
    fields.length !== 0 && fields.every((field) => field instanceof NumericField && !field.shared)
  );
}

function ensureFlatStore(ctx: WorldContext, store: object): FlatStore {
  let state = ctx.flatStores.get(store);
  if (state === undefined) {
    state = { columns: {}, whole: true, pages: [], low: 0, high: 0, capacity: 0, readers: new Set() };
    ctx.flatStores.set(store, state);
  }
  return state;
}

/**
 * Makes the pages of a store for one page of entity ids as views of the world's flat columns,
 * which grow to hold it. False when the page is one the columns do not take, and the caller then
 * makes the pages.
 */
export function addFlatPage(ctx: WorldContext, schema: Schema, store: Pages, page: number): boolean {
  const state = ensureFlatStore(ctx, store);
  const { pages, columns } = state;
  const inside = pages.length !== 0 && page >= state.low && page < state.high;
  if (!state.whole && !inside) return false;
  const low = pages.length === 0 ? page : Math.min(state.low, page);
  const high = pages.length === 0 ? page + 1 : Math.max(state.high, page + 1);
  if (high - low > 2 * (pages.length + 1)) {
    state.whole = false;
    tellReaders(state);
    return false;
  }
  const keys = Object.keys(schema);
  if (low !== state.low || high - low > state.capacity) {
    let capacity = Math.max(state.capacity, 1);
    while (capacity < high - low) capacity *= 2;
    keys.forEach((key, slot) => {
      const field = (schema as Record<string, NumericField>)[key];
      const column = createColumn(field, capacity * 1024, slot) as NumericColumn;
      const size = column.length / capacity;
      if (pages.length !== 0) column.set(columns[key], (state.low - low) * size);
      for (const at of pages) store[key][at] = viewPage(column, size, at - low);
      columns[key] = column;
    });
    state.capacity = capacity;
    tellReaders(state);
  }
  state.low = low;
  state.high = high;
  pages.push(page);
  for (const key of keys) {
    const column = columns[key];
    setPage(store[key], page, viewPage(column, column.length / state.capacity, page - low));
  }
  return true;
}

function viewPage(column: NumericColumn, size: number, at: number): NumericColumn {
  return column.subarray(at * size, (at + 1) * size);
}

function tellReaders(state: FlatStore) {
  for (const reader of state.readers) reader.moved = true;
  state.readers.clear();
}

/**
 * The flat columns a world reads a store by and the entity id they start at, for a reader that
 * keeps them and is marked when they change. None when the schema is not one for flat columns,
 * when they do not hold every page the world has of the store, or when it has no page yet. The
 * reader is marked when the first page comes too.
 */
export function bindFlatColumns(
  ctx: WorldContext,
  schema: Schema,
  store: object,
  reader: FlatReader
): { columns: Record<string, NumericColumn>; first: number } | undefined {
  if (!isFlatSchema(schema)) return undefined;
  const state = ensureFlatStore(ctx, store);
  if (!state.whole) return undefined;
  state.readers.add(reader);
  if (state.pages.length === 0) return undefined;
  return { columns: state.columns, first: state.low * 1024 };
}

/** Forgets the columns of a store whose pages the world gave back. */
export function dropFlatColumns(ctx: WorldContext, store: object) {
  const state = ctx.flatStores.get(store);
  if (state === undefined) return;
  ctx.flatStores.delete(store);
  tellReaders(state);
}
