import type { OwnedTable } from '../query/types';
import { NumericField } from './numeric';
import { isRequired, resolveSchema } from './schema';
import { columnStagger } from './stores';
import type { Column, NumericColumn, RowSchema } from './types';

type Field = { name: string; field: unknown; stride: number };
type TypedField = Field & { field: NumericField };

/**
 * Makes the value of a trait whose schema is in brackets: a table that belongs to the entity. Its
 * rows are no entities. They are found by their index and live as long as the table.
 */
export function createOwnedTableFactory<T extends RowSchema>(schemas: readonly [T]) {
  const [schema] = schemas;
  if (schemas.length !== 1 || schema === null || typeof schema !== 'object') {
    throw new Error('Koota: [ROW_SCHEMA] Brackets hold one schema, which describes a row.');
  }
  const fields = Object.entries(resolveSchema(schema, false)).map(([name, field]): Field => {
    if (isRequired(field)) {
      throw new Error(`Koota: [ROW_SCHEMA] New rows hold defaults, so ${name} needs one.`);
    }
    const value = field instanceof NumericField ? field.value : field;
    return { name, field, stride: Array.isArray(value) ? value.length : 1 };
  });
  if (fields.length === 0) {
    throw new Error('Koota: [ROW_SCHEMA] The rows of a table need at least one field.');
  }
  // The widest numbers come first, so every field starts where its numbers are aligned.
  const typed = fields
    .filter((field): field is TypedField => field.field instanceof NumericField)
    .sort((a, b) => b.field.array.BYTES_PER_ELEMENT - a.field.array.BYTES_PER_ELEMENT);
  const plain = fields.filter(({ field }) => !(field instanceof NumericField));

  return () => new RowTable(fields, typed, plain) as unknown as OwnedTable<T>;
}

class RowTable {
  count = 0;
  revision = 0;
  readonly columns: Record<string, Column> = {};
  #capacity = 0;
  #typed: TypedField[];
  #plain: Field[];

  constructor(fields: Field[], typed: TypedField[], plain: Field[]) {
    this.#typed = typed;
    this.#plain = plain;
    // The columns keep the order of the schema.
    for (const { name } of fields) this.columns[name] = [];
    this.#allocate(0, 0);
  }

  resize(count: number) {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`Koota: A table cannot have ${count} rows.`);
    }
    if (count === this.count) return;
    const kept = Math.min(this.count, count);
    const isNew = count > this.#capacity;
    if (isNew) this.#allocate(Math.max(count, this.#capacity * 2), kept);
    if (count > kept) {
      for (const { name, field, stride } of this.#typed) {
        fillTyped(this.columns[name] as NumericColumn, field.value, kept, count, stride, isNew);
      }
    }
    for (const field of this.#plain) {
      resizePlain(this.columns[field.name] as unknown[], field, kept, count);
    }
    this.count = count;
    this.revision++;
  }

  /** Lays the typed columns one after the other in one block and copies the rows that stay. */
  #allocate(capacity: number, kept: number) {
    for (const shared of [false, true]) {
      const fields = this.#typed.filter(({ field }) => field.shared === shared);
      let bytes = 0;
      const offsets = fields.map(({ field, stride }) => {
        const size = capacity * stride * field.array.BYTES_PER_ELEMENT;
        // Columns a power of two apart slow each other down. See createColumn.
        if (columnStagger && size >= 16384) bytes += 64;
        const offset = bytes;
        bytes += size;
        return offset;
      });
      const Buffer =
        shared && typeof SharedArrayBuffer !== 'undefined' ? SharedArrayBuffer : ArrayBuffer;
      const block = new Buffer(bytes);
      fields.forEach(({ name, field, stride }, i) => {
        const View: new (buffer: ArrayBufferLike, offset: number, length: number) => NumericColumn =
          field.array;
        const column = new View(block, offsets[i], capacity * stride);
        if (kept > 0) {
          column.set((this.columns[name] as NumericColumn).subarray(0, kept * stride));
        }
        this.columns[name] = column;
      });
    }
    this.#capacity = capacity;
  }
}

function fillTyped(
  column: NumericColumn,
  value: number | readonly number[],
  start: number,
  end: number,
  stride: number,
  isZeroed: boolean
) {
  const first = typeof value === 'number' ? value : value[0];
  if (typeof value === 'number' || value.every((number) => Object.is(number, first))) {
    if (!isZeroed || !Object.is(first, 0)) column.fill(first, start * stride, end * stride);
  } else {
    for (let row = start; row < end; row++) column.set(value, row * stride);
  }
}

function resizePlain(column: unknown[], { field, stride }: Field, kept: number, count: number) {
  column.length = kept * stride;
  for (let row = kept; row < count; row++) {
    if (Array.isArray(field)) column.push(...field);
    else column.push(typeof field === 'function' ? field() : field);
  }
}
