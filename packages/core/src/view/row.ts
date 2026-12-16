import type { TableRow } from '../query/types';
import type { RowProjection } from './types';

/** The Row term's entry in a projection. It reads no trait, so one serves every selection. */
export const rowProjection: RowProjection = { mode: 'row' };

/**
 * The row a walk or a lookup hands over for the Row term. Each keeps one and writes it for every
 * entity. The index comes second, since a store to an object's first field has V8 read the
 * length of every array in the loop again.
 */
export function createRow(): TableRow {
  return { table: undefined!, index: 0 };
}

export function createRowError(): Error {
  return new Error(
    'Koota: [ROW_QUERY] Row needs a query that keeps its entities in tables. A query with a tracking, Where, relation target or key term keeps a list, and so does an ordered relation. Read the row there with get() on a query of traits.'
  );
}
