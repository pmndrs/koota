import { PAGE_SIZE } from '../entity/handle';
import { fieldDefault, NumericField } from './numeric';
import type { Column, NumericColumn } from './types';

// A column holds one field of many rows in one array. Everything that stores rows by field makes
// its columns here, so where they start in memory and how they grow is decided in one place.

/** How many elements a field takes in its column, which is more than one only for a tuple. */
export function getFieldStride(field: unknown): number {
  const value = fieldDefault(field);
  return Array.isArray(value) ? value.length : 1;
}

/** One filled page per default value, split by element kind so V8 keeps numeric columns unboxed. */
const numberTemplates = new Map<number, number[]>();
const numberTupleTemplates = new Map<readonly number[], number[]>();
const objectTemplates = new Map<unknown, unknown[]>();

function isNumberTuple(field: unknown): field is readonly number[] {
  if (!Array.isArray(field)) return false;
  for (let i = 0; i < field.length; i++) {
    if (typeof field[i] !== 'number') return false;
  }
  return field.length > 0;
}

function ensureNumberTemplate(value: number): number[] {
  let template = numberTemplates.get(value);
  if (template === undefined) {
    template = Array.from({ length: PAGE_SIZE }, () => value);
    numberTemplates.set(value, template);
  }
  return template;
}

function ensureNumberTupleTemplate(tuple: readonly number[]): number[] {
  let template = numberTupleTemplates.get(tuple);
  if (template === undefined) {
    const stride = tuple.length;
    template = Array.from({ length: PAGE_SIZE * stride }, (_, i) => tuple[i % stride]);
    numberTupleTemplates.set(tuple, template);
  }
  return template;
}

function ensureObjectTemplate(field: unknown): unknown[] {
  // Factory defaults share one template so the cache never retains a factory's closure.
  const key = typeof field === 'function' ? undefined : field;
  let template = objectTemplates.get(key);
  if (template === undefined) {
    const values = Array.isArray(key) ? key : [key];
    template = Array.from({ length: PAGE_SIZE * values.length }, (_, i) => values[i % values.length]);
    objectTemplates.set(key, template);
  }
  return template;
}

let columnStagger = true;

/**
 * Turns the stagger of large typed columns on or off for columns created from now on. With it
 * off every column starts at the start of its buffer.
 */
export function setColumnStagger(enabled: boolean) {
  columnStagger = enabled;
}

let nextSlot = 0;

/**
 * Takes slots for the columns of a table that manages its own rows. A loop can walk such tables of
 * several traits together, so each trait gets the slots after those of the last one.
 */
export function takeSlots(count: number): number {
  const first = nextSlot;
  nextSlot += count;
  return first;
}

/**
 * Makes a column with room for a number of rows. A tuple takes as many elements as it is long, so
 * its rows lie one after the other. The slot is the place the column has among those walked with it.
 */
export function createColumn(field: unknown, capacity: number, slot: number): Column {
  if (capacity === 0 && !(field instanceof NumericField)) return [];
  if (typeof field === 'number') return ensureNumberTemplate(field).slice(0, capacity);
  if (field instanceof NumericField) {
    const stride = typeof field.value === 'number' ? 1 : field.value.length;
    const length = capacity * stride;
    const bytes = length * field.array.BYTES_PER_ELEMENT;
    // A large buffer starts at a page of memory, so columns of one size line up with each other.
    // A walk that reads and writes several of them row by row then runs several times slower.
    // Each column starts a different number of cache lines into its buffer, which keeps them apart.
    // See https://github.com/Kobzol/hardware-effects/blob/master/4k-aliasing/README.md
    const offset = columnStagger && bytes >= 4096 ? (slot & 63) * 64 : 0;
    const Buffer =
      field.shared && typeof SharedArrayBuffer !== 'undefined' ? SharedArrayBuffer : ArrayBuffer;
    const View: new (buffer: ArrayBufferLike, offset: number, length: number) => NumericColumn =
      field.array;
    const column =
      offset === 0 && Buffer === ArrayBuffer
        ? new field.array(length)
        : new View(new Buffer(bytes + offset), offset, length);
    // A missing table term reads the single default row at archetype zero.
    if (capacity === 1) {
      if (typeof field.value === 'number') column[0] = field.value;
      else column.set(field.value);
    }
    return column;
  }
  if (isNumberTuple(field)) {
    return ensureNumberTupleTemplate(field).slice(0, capacity * field.length);
  }
  return ensureObjectTemplate(field).slice(0, capacity * (Array.isArray(field) ? field.length : 1));
}

function growNumberColumn(page: number[], value: number, capacity: number) {
  for (let i = page.length; i < capacity; i++) page.push(value);
}

function growNumberTupleColumn(page: number[], tuple: readonly number[], capacity: number) {
  const stride = tuple.length;
  const end = capacity * stride;
  for (let i = page.length; i < end; i++) page.push(tuple[i % stride]);
}

function growObjectColumn(page: unknown[], field: unknown, capacity: number) {
  if (Array.isArray(field)) {
    const stride = field.length;
    const end = capacity * stride;
    for (let i = page.length; i < end; i++) page.push(field[i % stride]);
  } else {
    const value = typeof field === 'function' ? undefined : field;
    for (let i = page.length; i < capacity; i++) page.push(value);
  }
}

/**
 * Gives a column room for more rows. A typed column is replaced by a longer one with the same
 * values, whose new rows hold zeros. Any other grows in place and its new rows hold the default.
 */
export function growColumn(column: Column, field: unknown, capacity: number, slot: number): Column {
  if (!Array.isArray(column)) {
    const next = createColumn(field, capacity, slot) as NumericColumn;
    if (column.length) next.set(column);
    return next;
  }
  if (typeof field === 'number') growNumberColumn(column as number[], field, capacity);
  else if (isNumberTuple(field)) growNumberTupleColumn(column as number[], field, capacity);
  else growObjectColumn(column, field, capacity);
  return column;
}

/** Fills the rows from first to end of a column with a default, which is an array for a tuple. */
export function fillColumn(column: Column, value: unknown, first: number, end: number) {
  if (!Array.isArray(value)) {
    if (end === first + 1) column[first] = value as never;
    else column.fill(value as never, first, end);
    return;
  }
  const stride = value.length;
  if (value.every((element) => Object.is(element, value[0]))) {
    column.fill(value[0] as never, first * stride, end * stride);
    return;
  }
  for (let c = 0; c < stride; c++) {
    const element = value[c];
    for (let i = first * stride + c; i < end * stride; i += stride) column[i] = element;
  }
}
