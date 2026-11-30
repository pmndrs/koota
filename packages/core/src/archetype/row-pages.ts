/**
 * How a row is recorded in the row pages of a space: two numbers per entity, the id of its
 * archetype and then its row there. This file imports nothing, so storage reads rows through it
 * without loading the archetypes that are built from storage's columns.
 */

/**
 * The id of the archetype an entity is in, read from the row pages of a space. It is 0 for an
 * entity that is not placed. Code that holds the pages and no graph reads a row through this and
 * the function below, so only this file knows how a row is recorded.
 */
export /* @inline @pure */ function readArchetypeId(rows: Uint32Array[], eid: number): number {
  return rows[eid >>> 10][(eid & 1023) << 1];
}

/** The row an entity has in its archetype, read from the row pages of a space. */
export /* @inline @pure */ function readRow(rows: Uint32Array[], eid: number): number {
  return rows[eid >>> 10][((eid & 1023) << 1) + 1];
}

/**
 * Source for compiled readers and walks, which find rows without a call. Each names its inputs
 * and the locals it leaves, so the code built around it never spells out how a row is recorded.
 */

/**
 * Finds the row of the entity whose id is in the local index, in the row pages the expression
 * names. Leaves the archetype's id in p, which is 0 for an entity that is not placed, and the
 * row in o.
 */
export function compileRowLookup(rows: string): string {
  return `var w = ${rows}[index >>> 10], s = (index & 1023) << 1, p = w[s], o = w[s + 1];`;
}

/** An expression for the row pages of the world a walk runs in, held in the local ctx. */
export function compileRowPages(): string {
  return 'ctx.archetypes.rows';
}

/**
 * Finds a row in one page of rows, the page for an entity page, by the entity's offset in it.
 * Leaves the archetype's id in ta and the row in row.
 */
export function compileRowAt(page: string, offset: string): string {
  return `var slot = ${offset} << 1, ta = ${page}[slot], row = ${page}[slot + 1];`;
}

/** An expression for the entities of the archetype whose id the expression given names, by row. */
export function compileRowMembers(archetype: string): string {
  return `ctx.archetypes.byId[${archetype}].entities`;
}
