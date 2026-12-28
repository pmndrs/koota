import {
  type TableColumns,
  createTableColumns,
  growTableColumns,
  nextCapacity,
  fillTableRows,
  truncateTableRows,
} from './table-columns';
import { isRequired, resolveSchema } from './schema';
import type { ResizableTable, RowSchema } from './types';

/** The fields of a row, from a schema in brackets. */
export function resolveRow(schemas: readonly [RowSchema]): Record<string, unknown> {
  const [schema] = schemas;
  if (schemas.length !== 1 || schema === null || typeof schema !== 'object') {
    throw new Error('Koota: [ROW_SCHEMA] Brackets hold one schema, which describes a row.');
  }
  const fields: Record<string, unknown> = resolveSchema(schema, false);
  if (Object.keys(fields).length === 0) {
    throw new Error('Koota: [ROW_SCHEMA] The rows of a table need at least one field.');
  }
  for (const name in fields) {
    if (isRequired(fields[name])) {
      throw new Error(`Koota: [ROW_SCHEMA] New rows hold defaults, so ${name} needs one.`);
    }
  }
  return fields;
}

/**
 * Makes the value of a trait whose schema is in brackets: a table that belongs to the entity. Its
 * rows are no entities. They are found by their index and live as long as the table. Tables share
 * the fields they are given, so an edit of a default reaches the new rows of all of them.
 */
export function createOwnedTable(fields: Record<string, unknown>): ResizableTable<TableColumns> {
  return new RowTable(fields);
}

class RowTable {
  count = 0;
  revision = 0;
  #columns?: TableColumns;
  #capacity = 0;
  #fields: Record<string, unknown>;

  constructor(fields: Record<string, unknown>) {
    this.#fields = fields;
  }

  // A first resize can allocate at the requested size. Once read, the group stays the same.
  get columns() {
    return (this.#columns ??= createTableColumns(this.#fields, 0, 0));
  }

  resize(count: number) {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`Koota: A table cannot have ${count} rows.`);
    }
    if (count === this.count) return;
    const fields = this.#fields;
    const growing = count > this.#capacity;
    if (growing) {
      const capacity = nextCapacity(this.#capacity, count);
      if (this.#columns) growTableColumns(fields, this.#columns, capacity, 0);
      else this.#columns = createTableColumns(fields, capacity, 0);
      this.#capacity = capacity;
    }
    const columns = this.#columns!;
    if (count > this.count) {
      try {
        fillTableRows(fields, columns, this.count, count);
      } catch (error) {
        truncateTableRows(fields, columns, this.count);
        throw error;
      }
    }
    if (count < this.count || (growing && count < this.#capacity)) {
      truncateTableRows(fields, columns, count);
    }
    this.count = count;
    this.revision++;
  }
}
