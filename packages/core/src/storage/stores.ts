import { compileFunction } from '../compile-function';
import type { ColumnFactories } from './column-allocator';
import { growColumn } from './columns';
import { NumericField } from './numeric';
import type { TableColumns } from './table-columns';
import type { Column, Schema, Store } from './types';

/** Stores share a constructor by field name. */
const storeFactories = new Map<string, () => unknown>();

// Every walk and query of a trait in an archetype sees the same columns.
export const $pages = Symbol('pages');
export type TablePages = { [$pages]: (TableColumns | undefined)[] };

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
  return compileFunction('p', 'o', 'store', writes.join(' ')) as (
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

/** A sparse trait's first page can start short. Numeric pages start full. */
export function growSparsePage(
  schema: Record<string, unknown>,
  store: Record<string, Column[]>,
  page: number,
  capacity: number
) {
  let slot = 0;
  for (const key in schema) {
    store[key][page] = growColumn(store[key][page], schema[key], capacity, slot++);
  }
}
