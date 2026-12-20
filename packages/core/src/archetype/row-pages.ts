/**
 * How a row is read from the row pages of a space: two numbers per entity, the id of its
 * archetype and then its row there. Code outside the archetype reads a row through this file. It
 * imports nothing, so storage can use it without loading the archetypes built from its columns.
 */

/** The id of the archetype an entity is in. It is 0 for an entity that is not placed. */
export /* @inline @pure */ function readArchetypeId(rows: Uint32Array[], eid: number): number {
  return rows[eid >>> 10][(eid << 22) >>> 21];
}

/** The row an entity has in its archetype. */
export /* @inline @pure */ function readRow(rows: Uint32Array[], eid: number): number {
  return rows[eid >>> 10][((eid << 22) >>> 21) + 1];
}

/**
 * Source for compiled code that finds the row of the entity whose id is in the local index, in
 * the row pages the expression names. Leaves the archetype's id in p, which is 0 for an entity
 * that is not placed, and the row in o.
 */
export function compileRowLookup(rows: string): string {
  return `var w = ${rows}[index >>> 10], s = (index << 22) >>> 21, p = w[s], o = w[s + 1];`;
}

/**
 * Source that finds a row in one page of rows by an entity's offset in its entity page. Leaves
 * the archetype's id in ta and the row in row.
 */
export function compileRowAt(page: string, offset: string): string {
  return `var slot = ${offset} << 1, ta = ${page}[slot], row = ${page}[slot + 1];`;
}
