import { PAGE_SIZE } from '../entity/handle';
import type { TraitInstance } from '../trait/types';
import type { Schema, Store } from './types';

export function createStore<T extends Schema>(schema: T): Store<T>;
export function createStore(schema: Schema): unknown {
  if (typeof schema === 'function') {
    return [];
  } else {
    const store: Record<string, unknown[]> = {};

    for (const key in schema) {
      store[key] = [];
    }

    return store;
  }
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
