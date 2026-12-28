import { PAGE_SIZE } from '../entity/handle';

/**
 * Where every entity of a space is: two numbers per entity id, the id of its archetype and then
 * its row there. Both are zero for an entity without a row. Code outside the archetype reads a
 * row through this file. It imports only the size of a page, so storage can use it without
 * loading the archetypes built from its columns.
 *
 * The numbers are in one array, so a row is found with a single read. The array is replaced when
 * it grows, so it is read from the table each time and never kept while the app's code can run.
 * Ids are leased in pages and handed out again, so it covers the most pages in use at once.
 */
export type RowTable = { at: Uint32Array };

export function createRowTable(): RowTable {
  return { at: new Uint32Array(0) };
}

/** Makes the table cover a number of entity pages. */
export function coverRowPages(rows: RowTable, pages: number) {
  const needed = pages * PAGE_SIZE * 2;
  if (needed <= rows.at.length) return;
  const at = new Uint32Array(Math.max(needed, rows.at.length * 2));
  at.set(rows.at);
  rows.at = at;
}

/** Leaves no row on an entity page, for the next world that leases it. */
export function clearRowPage(rows: RowTable, page: number) {
  rows.at.fill(0, page * PAGE_SIZE * 2, (page + 1) * PAGE_SIZE * 2);
}

/** The id of the archetype an entity is in. It is 0 for an entity that is not placed. */
export /* @inline @pure */ function readArchetypeId(rows: RowTable, eid: number): number {
  return rows.at[eid << 1];
}

/** The row an entity has in its archetype. */
export /* @inline @pure */ function readRow(rows: RowTable, eid: number): number {
  return rows.at[(eid << 1) + 1];
}

/**
 * Source for compiled code that finds the row of the entity whose id is in the local index, in
 * the row table the expression names. Leaves the archetype's id in p, which is 0 for an entity
 * that is not placed, and the row in o.
 */
export function compileRowLookup(rows: string): string {
  return `var w = ${rows}.at, s = index << 1, p = w[s], o = w[s + 1];`;
}

/** The same for an entity, which leaves the archetype's id in ta and the row in row. */
export function compileRowOf(rows: string, entity: string): string {
  return `var words = ${rows}.at, slot = (${entity} & 0xffffff) << 1, ta = words[slot], row = words[slot + 1];`;
}
