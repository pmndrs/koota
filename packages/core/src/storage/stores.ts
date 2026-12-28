import { compileFunction } from '../compile-function';
import { PAGE_SIZE } from '../entity/handle';
import type { TraitInstance } from '../trait/types';
import { createColumn, growColumn } from './columns';
import { NumericField } from './numeric';
import type { Column, Schema, Store } from './types';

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
    factory = compileFunction(
      `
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
  return compileFunction(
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
  return compileFunction('p', 'o', 'store', writes.join(' ')) as (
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
    if (field instanceof NumericField) continue;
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

/**
 * Extend existing columns to a larger capacity and report if any changed identity. Every
 * field must already have a column at pageId with the same entity capacity. A page of rows by
 * entity id stops at PAGE_SIZE. The column of an archetype has no such limit. The slot is that of
 * the first field.
 */
export function growColumns(
  schema: Record<string, unknown>,
  store: Record<string, Column[]> & PageCache,
  pageId: number,
  capacity: number,
  slot: number
) {
  const columns = store[$pages]?.[pageId];
  let replaced = false;
  for (const key in schema) {
    const column = store[key][pageId];
    const grown = growColumn(column, schema[key], capacity, slot++);
    if (grown === column) continue;
    store[key][pageId] = grown;
    if (columns) columns[key] = grown;
    replaced = true;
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
  let slot = 0;
  for (const key in store) store[key][id] ??= createColumn(schema[key], PAGE_SIZE, slot++);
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
    factory = compileFunction(
      `
      // page ${pageFactories.size}
      function Page(store, id) { ${fields.join(' ')} }
      return function createPage(store, id) { return new Page(store, id); };`
    )() as PageFactory;
    pageFactories.set(layout, factory);
  }
  return factory(store, id);
}
