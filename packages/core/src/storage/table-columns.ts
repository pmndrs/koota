import { createColumn, fillColumn, getFieldStride, growColumn, takeSlots } from './columns';
import type { TableAllocator } from './column-allocator';
import { compileFunction } from '../compile-function';
import { fieldDefault, NumericField } from './numeric';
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
export function createTableColumns(
  schema: Fields,
  capacity: number,
  slot: number,
  allocator?: TableAllocator
) {
  const columns = new TableColumns();
  for (const key in schema) {
    const factory = allocator?.fields[key];
    columns[key] = factory
      ? (factory(allocator!.world, capacity) as Column)
      : createColumn(schema[key], capacity, slot);
    slot++;
  }
  return columns;
}

/** Keep the group alive across growth. A replaced array invalidates direct bindings. */
export function growTableColumns(
  schema: Fields,
  columns: TableColumns,
  capacity: number,
  slot: number,
  allocator?: TableAllocator
) {
  let replaced = false;
  for (const key in schema) {
    const before = columns[key];
    const factory = allocator?.fields[key];
    const after = factory
      ? (factory(allocator!.world, capacity, before) as Column)
      : growColumn(before, schema[key], capacity, slot);
    slot++;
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

export type TableRows = {
  /** Makes the columns of a table without rows. */
  create(): TableColumns;
  /** Adds the rows from first to end, which are the last ones, and makes room for them. */
  fill(columns: TableColumns, first: number, end: number): void;
};

/**
 * Compiles how a table that manages its own rows gets them, so adding one walks no fields. Typed
 * columns all have room for the same number of rows. Any other holds exactly the rows there are.
 * The defaults are read on every call, so an edit of the schema reaches it.
 */
export function compileTableRows(schema: Fields): TableRows {
  const empty: Column[] = [];
  const creates: string[] = [];
  const binds: string[] = [];
  const grows: string[] = [];
  const keeps: string[] = [];
  const writes: string[] = [];
  let room = '';
  const keys = Object.keys(schema);
  const firstSlot = takeSlots(keys.length);
  keys.forEach((key, k) => {
    const field = schema[key];
    const name = JSON.stringify(key);
    const slot = firstSlot + k;
    const stride = getFieldStride(field);
    const isTyped = field instanceof NumericField;
    // A typed column without rows holds nothing, so tables can share one.
    empty.push(createColumn(field, 0, slot));
    creates.push(`columns[${name}] = ${isTyped ? `empty[${k}]` : '[]'};`);
    binds.push(`var c${k} = columns[${name}], d${k} = schema[${name}]${isTyped ? '.value' : ''};`);
    if (isTyped) {
      room ||= `c${k}.length / ${stride}`;
      grows.push(`var g${k} = growColumn(c${k}, schema[${name}], capacity, ${slot});`);
      keeps.push(`columns[${name}] = c${k} = g${k};`);
    }
    if (Array.isArray(fieldDefault(field))) {
      for (let i = 0; i < stride; i++) writes.push(`c${k}[row * ${stride} + ${i}] = d${k}[${i}];`);
    } else writes.push(`c${k}[row] = d${k}${typeof field === 'function' ? '()' : ''};`);
  });
  // A factory can throw. Keep new arrays private until all the defaults have been written.
  const stage = room && keys.some((key) => typeof schema[key] === 'function');
  return compileFunction(
    'schema',
    'empty',
    'TableColumns',
    'nextCapacity',
    'growColumn',
    'fillTableRows',
    `return {
      create: function () {
        var columns = new TableColumns();
        ${creates.join(' ')}
        return columns;
      },
      fill: function (columns, first, end) {
        ${binds.join(' ')}
        ${
          room &&
          `if (${room} < end) {
            var capacity = nextCapacity(${room}, end);
            ${grows.join(' ')}
            ${stage ? 'var original = columns; columns = Object.assign(new TableColumns(), columns);' : ''}
            ${keeps.join(' ')}
          }`
        }
        if (end - first > 64) fillTableRows(schema, columns, first, end);
        else for (var row = first; row < end; row++) { ${writes.join(' ')} }
        ${stage ? 'if (original) Object.assign(original, columns);' : ''}
      }
    };`
  )(schema, empty, TableColumns, nextCapacity, growColumn, fillTableRows) as TableRows;
}

/** Drop references held by removed rows. Typed columns keep their capacity. */
export function truncateTableRows(schema: Fields, columns: TableColumns, count: number) {
  for (const key in schema) {
    const column = columns[key];
    if (Array.isArray(column)) column.length = count * getFieldStride(schema[key]);
  }
}
