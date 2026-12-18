import { PAGE_SIZE } from '../entity/handle';
import type { TraitInstance } from '../trait/types';
import type { ColumnFactories } from './column-allocator';
import { NumericField } from './numeric';
import type { Column, NumericColumn, Schema, Store } from './types';

type ColumnPage = Record<string, Column>;
type PageFactory = (store: Record<string, Column[]>, id: number) => ColumnPage;

/** Stores share a constructor by field name. Pages also distinguish the array kinds. */
const storeFactories = new Map<string, () => unknown>();
const pageFactories = new Map<string, PageFactory>();

// Each typed table store shares one page per archetype across all active walks.
export const $pages = Symbol('pages');
export type PageCache = { [$pages]?: (ColumnPage | undefined)[] };

/**
 * Returns the function that makes a schema's store. A store of fields is made by a constructor,
 * since an object built from an empty literal shares its shape with an app's own objects that
 * have the same keys, and V8 would then store every number written to those as an object.
 * Traits with the same keys share one constructor and so one store shape. Their accessors
 * compile from the same source, which V8 gives one set of feedback, and a shape per trait would
 * make every store read in them a lookup.
 */
export function createStoreFactory<T extends Schema>(schema: T): () => Store<T>;
export function createStoreFactory(schema: Schema): () => unknown {
  if (typeof schema === 'function') return () => [];
  const fields = Object.keys(schema)
    .map((key) => `this[${JSON.stringify(key)}] = [];`)
    .join(' ');
  let factory = storeFactories.get(fields);
  if (factory === undefined) {
    factory = new Function(
      `'use strict';
      function Store() { ${fields} }
      return function createStore() { return new Store(); };`
    )() as () => unknown;
    storeFactories.set(fields, factory);
  }
  return factory;
}

function releaseAoS(index: number, store: any) {
  store[index >>> 10][index & 1023] = undefined;
}

/**
 * Compile the release of the references a removed value holds. Numeric and boolean columns hold
 * none, so a schema of only those has nothing to release.
 */
export function createReleaseFunction(
  schema: Schema
): ((index: number, store: any) => void) | undefined {
  if (typeof schema === 'function') return releaseAoS;
  const writes = compileClearWrites(schema);
  if (writes.length === 0) return;
  return new Function(
    'index',
    'store',
    `var p = index >>> 10, o = index & 1023; ${writes.join(' ')}`
  ) as (index: number, store: any) => void;
}

/** The same cleanup for a row named by its page and offset, as a table row is. */
export function createRowClearFunction(
  schema: Schema,
  allocated?: ColumnFactories
): ((p: number, o: number, store: any) => void) | undefined {
  if (typeof schema === 'function') {
    return (p, o, store) => {
      store[p][o] = undefined;
    };
  }
  const writes = compileClearWrites(schema, allocated);
  if (writes.length === 0) return;
  return new Function('p', 'o', 'store', writes.join(' ')) as (
    p: number,
    o: number,
    store: any
  ) => void;
}

/** One write of undefined for every element that can hold a reference, at page p and offset o. */
function compileClearWrites(schema: Record<string, unknown>, allocated?: ColumnFactories): string[] {
  const writes: string[] = [];
  for (const key in schema) {
    const field = schema[key];
    if (allocated?.[key] || field instanceof NumericField) continue;
    const column = `store[${JSON.stringify(key)}][p]`;
    if (Array.isArray(field)) {
      const refOffsets: number[] = [];
      for (let i = 0; i < field.length; i++) {
        if (typeof field[i] !== 'number' && typeof field[i] !== 'boolean') refOffsets.push(i);
      }
      if (refOffsets.length === 1) {
        writes.push(`${column}[o * ${field.length} + ${refOffsets[0]}] = undefined;`);
      } else if (refOffsets.length > 1) {
        const clears = refOffsets.map((i) => `c[b + ${i}] = undefined;`).join(' ');
        writes.push(`{ var c = ${column}, b = o * ${field.length}; ${clears} }`);
      }
    } else if (typeof field !== 'number' && typeof field !== 'boolean') {
      writes.push(`${column}[o] = undefined;`);
    }
  }
  return writes;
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

/**
 * Create a packed column, interleaving tuple elements for each row. The slot is the place a
 * column has among the columns of its table.
 */
export function createColumn(field: unknown, capacity = PAGE_SIZE, slot = 0): Column {
  if (typeof field === 'number') return ensureNumberTemplate(field).slice(0, capacity);
  if (field instanceof NumericField) {
    const stride = typeof field.value === 'number' ? 1 : field.value.length;
    const length = capacity * stride;
    const bytes = length * field.array.BYTES_PER_ELEMENT;
    // Buffers of one size are placed a power of two apart in memory, where a walk that reads
    // and writes several columns row by row runs several times slower. Each large column of a
    // table starts a different number of cache lines into its buffer, which keeps them apart.
    // See https://github.com/Kobzol/hardware-effects/blob/master/4k-aliasing/README.md
    const offset = columnStagger && bytes >= 16384 ? (slot & 63) * 64 : 0;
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
 * Extend existing columns to a larger capacity and report if any changed identity. Every
 * field must already have a column at pageId with the same entity capacity. A page of rows by
 * entity id stops at PAGE_SIZE. The column of an archetype has no such limit, and its first
 * field has the slot given.
 */
export function growColumns(
  schema: Record<string, unknown>,
  store: Record<string, Column[]> & PageCache,
  pageId: number,
  capacity: number,
  slot = 0,
  allocator?: { world: object; fields: ColumnFactories }
) {
  const columns = store[$pages]?.[pageId];
  let replaced = false;
  for (const key in schema) {
    const field = schema[key];
    const page = store[key][pageId];
    if (!Array.isArray(page)) {
      const factory = allocator?.fields[key];
      const next = (
        factory ? factory(allocator!.world, capacity, page) : createColumn(field, capacity, slot)
      ) as NumericColumn;
      if (!factory) next.set(page);
      store[key][pageId] = next;
      if (columns) columns[key] = next;
      replaced = true;
    } else if (typeof field === 'number') growNumberColumn(page as number[], field, capacity);
    else if (isNumberTuple(field)) growNumberTupleColumn(page as number[], field, capacity);
    else growObjectColumn(page, field, capacity);
    slot++;
  }
  return replaced;
}

/**
 * The columns of one page of a trait's store, by field for a schema trait and the record list
 * for any other. Missing columns are created so a later add can use the same page. Built with
 * a constructor per layout so its shape stays distinct from user object literals.
 */
export function getColumnPage(instance: TraitInstance, id: number) {
  const store = instance.store;
  if (Array.isArray(store)) return (store[id] ??= []);
  const pages = (store as PageCache)[$pages];
  if (pages?.[id]) return pages[id];
  const schema = instance.schema as Record<string, unknown>;
  for (const key in store) store[key][id] ??= createColumn(schema[key]);
  const page = createPage(store, id);
  if (pages) pages[id] = page;
  return page;
}

export function createPage(store: Record<string, Column[]>, id: number) {
  const keys = Object.keys(store);
  const layout = keys.map((key) => key + ':' + store[key][id].constructor.name).join(',');
  let factory = pageFactories.get(layout);
  if (factory === undefined) {
    const fields = keys.map((key) => {
      const name = JSON.stringify(key);
      return `this[${name}] = store[${name}][id];`;
    });
    factory = new Function(
      `'use strict';
      // page ${pageFactories.size}
      function Page(store, id) { ${fields.join(' ')} }
      return function createPage(store, id) { return new Page(store, id); };`
    )() as PageFactory;
    pageFactories.set(layout, factory);
  }
  return factory(store, id);
}
