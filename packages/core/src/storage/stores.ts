import { PAGE_SIZE } from '../entity/handle';
import type { TraitInstance } from '../trait/types';
import type { Schema, Store } from './types';

/** The function that makes a store, per list of keys. */
const storeFactories = new Map<string, () => unknown>();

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
  const writes: string[] = [];
  for (const key in schema) {
    const field = schema[key];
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
  if (writes.length === 0) return;
  return new Function(
    'index',
    'store',
    `var p = index >>> 10, o = index & 1023; ${writes.join(' ')}`
  ) as (index: number, store: any) => void;
}

/** Compile the copy of one row to another address. A tag stores nothing, so it has none. */
export function createCopyFunction(
  schema: Schema
): ((store: any, from: number, to: number) => void) | undefined {
  if (typeof schema === 'function') {
    return (store, from, to) => {
      store[to >>> 10][to & 1023] = store[from >>> 10][from & 1023];
    };
  }
  const writes: string[] = [];
  for (const key in schema) {
    const field = schema[key];
    const column = `store[${JSON.stringify(key)}]`;
    writes.push(`s = ${column}[fp]; d = ${column}[tp];`);
    if (Array.isArray(field)) {
      for (let i = 0; i < field.length; i++) {
        writes.push(`d[t * ${field.length} + ${i}] = s[f * ${field.length} + ${i}];`);
      }
    } else writes.push('d[t] = s[f];');
  }
  if (writes.length === 0) return;
  return new Function(
    'store',
    'from',
    'to',
    `var fp = from >>> 10, f = from & 1023, tp = to >>> 10, t = to & 1023, s, d; ${writes.join(' ')}`
  ) as (store: any, from: number, to: number) => void;
}

/** One filled page per default value, shared by creation and growth. */
const columnTemplates = new Map<unknown, unknown[]>();

function ensureColumnTemplate(field: unknown): unknown[] {
  // Factory defaults share one template so the cache never retains a factory's closure.
  const key = typeof field === 'function' ? undefined : field;
  let template = columnTemplates.get(key);
  if (template === undefined) {
    const values = Array.isArray(key) ? key : [key];
    // Array.from lets V8 specialize each template. Growing a shared array literal here can
    // make later numeric columns box every float after a boolean template uses the same site.
    template = Array.from({ length: PAGE_SIZE * values.length }, (_, i) => values[i % values.length]);
    columnTemplates.set(key, template);
  }
  return template;
}

/** Create a packed column with capacity of 1..PAGE_SIZE entity slots, interleaving tuples. */
export function createColumn(field: unknown, capacity = PAGE_SIZE): unknown[] {
  return ensureColumnTemplate(field).slice(0, capacity * (Array.isArray(field) ? field.length : 1));
}

/**
 * Extend existing columns to at most PAGE_SIZE entity slots, preserving their identity and values.
 * Every field must already have a column at pageId with the same entity capacity.
 */
export function growColumns(
  schema: Record<string, unknown>,
  store: Record<string, unknown[][]>,
  pageId: number,
  capacity: number
) {
  for (const key in schema) {
    const field = schema[key];
    const page = store[key][pageId];
    const template = ensureColumnTemplate(field);
    const end = capacity * (Array.isArray(field) ? field.length : 1);
    for (let i = page.length; i < end; i++) page.push(template[i]);
  }
}

/**
 * The columns of one page of a trait's store, by field for a schema trait and the record list
 * for any other. Missing columns are created so a later add can use the same page.
 */
export function getColumnPage(instance: TraitInstance, id: number) {
  const store = instance.store;
  if (Array.isArray(store)) return (store[id] ??= []);
  const schema = instance.schema as Record<string, unknown>;
  const page: Record<string, unknown[]> = {};
  for (const key in store) page[key] = store[key][id] ??= createColumn(schema[key]);
  return page;
}
