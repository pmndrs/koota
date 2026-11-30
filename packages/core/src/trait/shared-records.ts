import { $internal, $read, $write } from '../internal';
import { createRowReader, createRowSetter } from '../storage/accessors';
import type { Schema } from '../storage/types';
import type { Trait, TraitInstanceArray } from './types';

/**
 * Worlds whose entities carry methods share entity ids, and a page of ids has one owner. A trait
 * stored by entity id therefore keeps one store for all of those worlds, as it keeps one mask
 * slot. An entity method then reads or writes the trait's record with the entity id alone, the
 * way it does for a table trait, and needs no world to find the store.
 */

/** Source that finds a record by entity id and answers nothing for an entity that lacks the trait. */
const locateHeld =
  'var p = index >>> 10, o = index & 1023; if ((rows.table[p][o << 2] & rows.bit) === 0) return;';

/**
 * The store a trait stored by entity id has for every world that shares entity ids, made the
 * first time one of them registers the trait. The reader and the writer of its records are put
 * on the trait itself, where entity methods find them. A tag stores nothing and gets neither.
 */
export function ensureSharedStore(trait: Trait): unknown {
  const context = trait[$internal] as {
    -readonly [K in keyof Trait[typeof $internal]]: Trait[typeof $internal][K];
  };
  if (context.sharedStore !== undefined) return context.sharedStore;
  const store = (context.sharedStore = context.createStore());
  const mask = context.sharedMask;
  const direct = trait as {
    [$read]?: (eid: number, out?: Record<string, unknown>) => unknown;
    [$write]?: (eid: number, value: unknown) => boolean | undefined;
  };
  if (context.type === 'soa') {
    const schema = trait.schema as Schema;
    direct[$read] = createRowReader(schema, locateHeld, mask, store);
    direct[$write] = createRowSetter(schema, locateHeld, mask, store);
  } else if (context.type === 'aos') {
    const pages = store as unknown[][];
    direct[$read] = (eid) =>
      (mask.table[eid >>> 10][(eid & 1023) << 2] & mask.bit) === 0
        ? undefined
        : pages[eid >>> 10][eid & 1023];
    direct[$write] = (eid, value) => {
      if ((mask.table[eid >>> 10][(eid & 1023) << 2] & mask.bit) === 0) return false;
      const page = pages[eid >>> 10];
      if (page[eid & 1023] === value) return false;
      page[eid & 1023] = value;
      return true;
    };
  }
  return store;
}

/**
 * Gives back the pages a world held in the stores its traits share with other worlds, so the
 * next owner of a page finds nothing of the last one.
 */
export function releaseSharedRecords(instances: TraitInstanceArray, ownedPages: number[]) {
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    if (instance === undefined) continue;
    const store = instance.store as unknown;
    if (store !== instance.trait[$internal].sharedStore) continue;
    if (Array.isArray(store)) for (const page of ownedPages) store[page] = undefined;
    else {
      for (const key in store as Record<string, unknown[]>) {
        const columns = (store as Record<string, unknown[]>)[key];
        for (const page of ownedPages) columns[page] = undefined;
      }
    }
  }
}
