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

/** Compile reference cleanup once. Numeric and boolean columns need no eviction work. */
export function createClearFunction(
  schema: Schema
): ((index: number, store: any) => void) | undefined {
  if (typeof schema === 'function') {
    return (index, store) => {
      store[index >>> 10][index & 1023] = undefined;
    };
  }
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
  schema: Schema
): ((p: number, o: number, store: any) => void) | undefined {
  if (typeof schema === 'function') {
    return (p, o, store) => {
      store[p][o] = undefined;
    };
  }
  const writes = compileClearWrites(schema);
  if (writes.length === 0) return;
  return new Function('p', 'o', 'store', writes.join(' ')) as (
    p: number,
    o: number,
    store: any
  ) => void;
}

/** One write of undefined for every element that can hold a reference, at page p and offset o. */
function compileClearWrites(schema: Record<string, unknown>): string[] {
  const writes: string[] = [];
  for (const key in schema) {
    const field = schema[key];
    const column = `store[${JSON.stringify(key)}][p]`;
    if (Array.isArray(field)) {
      for (let i = 0; i < field.length; i++) {
        if (typeof field[i] !== 'number' && typeof field[i] !== 'boolean') {
          writes.push(`${column}[o * ${field.length} + ${i}] = undefined;`);
        }
      }
    } else if (typeof field !== 'number' && typeof field !== 'boolean') {
      writes.push(`${column}[o] = undefined;`);
    }
  }
  return writes;
}

/** One filled page per default value, shared by creation and growth. */
const columnTemplates = new Map<unknown, unknown[]>();

/**
 * The template for a default, built on first use. Array.of gives each template its own elements
 * kind instead of sharing a literal site. Factory defaults all start undefined and share one
 * template, since keying by the factory would keep whatever it closes over alive, such as a world.
 */
function ensureColumnTemplate(field: unknown): unknown[] {
  const key = typeof field === 'function' ? undefined : field;
  let template = columnTemplates.get(key);
  if (template === undefined) {
    template = Array.of<unknown>();
    if (Array.isArray(key)) {
      for (let i = 0; i < PAGE_SIZE; i++) {
        for (let c = 0; c < key.length; c++) template.push(key[c]);
      }
    } else {
      for (let i = 0; i < PAGE_SIZE; i++) template.push(key);
    }
    columnTemplates.set(key, template);
  }
  return template;
}

/** Create a packed column with capacity of 1..PAGE_SIZE entity slots, interleaving tuples. */
export function createColumn(field: unknown, capacity = PAGE_SIZE): unknown[] {
  return ensureColumnTemplate(field).slice(0, capacity * (Array.isArray(field) ? field.length : 1));
}

/**
 * Extend existing columns to a larger capacity, preserving their identity and values. Every
 * field must already have a column at pageId with the same entity capacity. A page of rows by
 * entity id stops at PAGE_SIZE. The column of an archetype has no such limit.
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
    // The template holds one page of defaults in row order, so a longer column reads it again.
    const end = capacity * (Array.isArray(field) ? field.length : 1);
    for (let i = page.length; i < end; i++) page.push(template[i % template.length]);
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
