import { PAGE_SIZE } from '../entity/handle';

/**
 * Where every entity of a space is: two numbers per entity id, the id of its archetype and then
 * its row there. Both are zero for an entity without a row. Code outside the archetype reads a
 * row through this file. It imports only the size of a page, so storage can use it without
 * loading the archetypes built from its columns.
 *
 * The numbers are in one array, so a row is found with a single read. The array is replaced when
 * it grows, so it is read from here each time and never kept while the app's code can run. Ids
 * are leased in pages and handed out again, so it covers the most pages in use at once.
 */
export type EntityRows = { at: Uint32Array };

/** Extends the rows until they cover the page limit. */
export function growEntityRows(rows: EntityRows, pageLimit: number) {
  const needed = pageLimit * PAGE_SIZE * 2;
  if (needed <= rows.at.length) return;
  const at = new Uint32Array(Math.max(needed, rows.at.length * 2));
  at.set(rows.at);
  rows.at = at;
}

/** Leaves no row on an entity page, for the next world that leases it. */
export function clearRowPage(rows: EntityRows, page: number) {
  rows.at.fill(0, page * PAGE_SIZE * 2, (page + 1) * PAGE_SIZE * 2);
}

/** The id of the archetype an entity is in. It is 0 for an entity that is not placed. */
export /* @inline @pure */ function readArchetypeId(rows: EntityRows, eid: number): number {
  return rows.at[eid << 1];
}

/** The row an entity has in its archetype. */
export /* @inline @pure */ function readRow(rows: EntityRows, eid: number): number {
  return rows.at[(eid << 1) + 1];
}

/**
 * Source for compiled code that finds the row of an entity by its id, in the rows the expression
 * names. Declares the archetype's id, which is 0 for an entity that is not placed, and the row.
 */
export function compileRowLookup(rows: string, eid = 'index', archetype = 'p', row = 'o'): string {
  return `var w = ${rows}.at, s = (${eid}) << 1, ${archetype} = w[s], ${row} = w[s + 1];`;
}
