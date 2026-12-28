import {
  type TableColumns,
  type TableRows,
  compileTableRows,
  truncateTableRows,
} from './table-columns';
import { isRequired, resolveSchema } from './schema';
import type { ResizableTable, RowSchema } from './types';

/** A factory of tables, which keeps the fields of a row for whatever has to know what they hold. */
export type TableFactory = (() => ResizableTable<TableColumns>) & {
  readonly row: Record<string, unknown>;
};

/**
 * Makes the schema of a record from a schema in brackets: a table that belongs to the entity or the
 * pair. Its rows are no entities. They are found by their index and live as long as the table. The
 * tables share the fields, so an edit of a default reaches the new rows of all of them.
 */
export function createTableFactory(schemas: readonly [RowSchema]): TableFactory {
  const row = resolveRow(schemas);
  let rows: TableRows | undefined;
  return Object.assign(() => new RowTable(row, (rows ??= compileTableRows(row))), { row });
}

function resolveRow(schemas: readonly [RowSchema]): Record<string, unknown> {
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

/** A table is what its properties say. A copy of them, such as a save, holds all of its rows. */
class RowTable {
  count = 0;
  revision = 0;
  readonly columns: TableColumns;
  #row: Record<string, unknown>;
  #rows: TableRows;
  #resizing = false;

  constructor(row: Record<string, unknown>, rows: TableRows) {
    this.columns = rows.create();
    this.#row = row;
    this.#rows = rows;
  }

  resize(count: number) {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`Koota: A table cannot have ${count} rows.`);
    }
    const { columns, count: before } = this;
    if (count === before) return;
    if (this.#resizing) throw new Error('Koota: A default cannot resize its own table.');
    if (count < before) truncateTableRows(this.#row, columns, count);
    else {
      this.#resizing = true;
      try {
        this.#rows.fill(columns, before, count);
      } catch (error) {
        // A default can throw. The table then still has the rows it had.
        truncateTableRows(this.#row, columns, before);
        throw error;
      } finally {
        this.#resizing = false;
      }
    }
    this.count = count;
    this.revision++;
  }
}
