import { createColumn, fillColumn, growColumn } from './columns';
import { NumericField } from './numeric';
import { isRequired, resolveSchema } from './schema';
import type { Column, OwnedTable, RowSchema } from './types';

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
export function createOwnedTable(fields: Record<string, unknown>): OwnedTable {
  return new RowTable(fields) as unknown as OwnedTable;
}

class RowTable {
  count = 0;
  revision = 0;
  readonly columns: Record<string, Column> = {};
  #capacity = 0;
  #fields: Record<string, unknown>;

  constructor(fields: Record<string, unknown>) {
    this.#fields = fields;
    let slot = 0;
    for (const name in fields) {
      const field = fields[name];
      this.columns[name] = field instanceof NumericField ? createColumn(field, 0, slot) : [];
      slot++;
    }
  }

  resize(count: number) {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`Koota: A table cannot have ${count} rows.`);
    }
    if (count === this.count) return;
    const kept = Math.min(this.count, count);
    const isFull = count > this.#capacity;
    const capacity = isFull ? Math.max(count, this.#capacity * 2) : this.#capacity;
    let slot = 0;
    for (const name in this.#fields) {
      const field = this.#fields[name];
      let column = this.columns[name];
      if (field instanceof NumericField) {
        if (isFull) column = this.columns[name] = growColumn(column, field, capacity, slot);
        if (count > kept) fillColumn(column, field.value, kept, count);
      } else resizePlain(column as unknown[], field, kept, count);
      slot++;
    }
    // A default can throw. The table then still has the rows and the room it had.
    this.#capacity = capacity;
    this.count = count;
    this.revision++;
  }
}

/** Gives a plain column exactly as many rows as there are, so it holds on to no value of others. */
function resizePlain(column: unknown[], field: unknown, kept: number, count: number) {
  column.length = kept * (Array.isArray(field) ? field.length : 1);
  for (let row = kept; row < count; row++) {
    if (Array.isArray(field)) column.push(...field);
    else column.push(typeof field === 'function' ? field() : field);
  }
}
