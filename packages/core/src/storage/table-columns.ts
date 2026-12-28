import { createColumn, fillColumn, getFieldStride, growColumn } from './columns';
import { fieldDefault } from './numeric';
import type { Column } from './types';

type Fields = Record<string, unknown>;

// Keep the objects holding arrays distinct from user records with the same field names.
export class TableColumns {
  [key: string]: Column;
}

export function nextCapacity(capacity: number, needed: number) {
  return Math.max(4, capacity * 2, needed);
}

/** One schema supplies one group of columns. Its first field starts at slot in the table. */
export function createTableColumns(schema: Fields, capacity: number, slot: number) {
  const columns = new TableColumns();
  for (const key in schema) {
    columns[key] = createColumn(schema[key], capacity, slot++);
  }
  return columns;
}

/** Keep the group alive across growth. A replaced array invalidates direct bindings. */
export function growTableColumns(
  schema: Fields,
  columns: TableColumns,
  capacity: number,
  slot: number
) {
  let replaced = false;
  for (const key in schema) {
    const before = columns[key];
    const after = growColumn(before, schema[key], capacity, slot++);
    if (before !== after) {
      columns[key] = after;
      replaced = true;
    }
  }
  return replaced;
}

/** Each added row gets its own factory values. A bulk spawn has only constant defaults. */
export function fillTableRows(schema: Fields, columns: TableColumns, first: number, end: number) {
  for (const key in schema) {
    const field = fieldDefault(schema[key]);
    const column = columns[key];
    if (typeof field === 'function') {
      for (let row = first; row < end; row++) column[row] = field();
    } else {
      if (Array.isArray(column)) {
        const size = end * getFieldStride(field);
        if (column.length < size) column.length = size;
      }
      fillColumn(column, field, first, end);
    }
  }
}

/** Drop references held by removed rows. Typed columns keep their capacity. */
export function truncateTableRows(schema: Fields, columns: TableColumns, count: number) {
  for (const key in schema) {
    const column = columns[key];
    if (Array.isArray(column)) column.length = count * getFieldStride(schema[key]);
  }
}
