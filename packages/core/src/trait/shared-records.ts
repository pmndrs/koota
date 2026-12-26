import { $internal, type $read, type $write } from '../internal';
import { createRowReader, createRowSetter, writeAoS } from '../storage/accessors';
import { grantEntityAccess } from '../storage/entity-access';
import type { EntityAccess, Schema } from '../storage/types';
import type { Trait, TraitInstanceArray } from './types';

/**
 * Worlds whose entities carry methods share entity ids, and a page of ids has one owner. A trait
 * stored by entity id therefore keeps one store for all of those worlds, as it keeps one mask
 * slot. An entity method then reads or writes the trait's record with the entity id alone, the
 * way it does for a table trait, and needs no world to find the store.
 */

/**
 * The store a trait stored by entity id has for every world that shares entity ids, made the
 * first time one of them registers the trait. Its reader and writer by entity id are compiled
 * around the trait's mask slot here and handed to storage, which gives the trait its access.
 */
export function ensureSharedStore(trait: Trait): unknown {
  const context = trait[$internal] as {
    -readonly [K in keyof Trait[typeof $internal]]: Trait[typeof $internal][K];
  };
  if (context.sharedStore !== undefined) return context.sharedStore;
  const store = (context.sharedStore = context.createStore());
  const mask = context.sharedMask;
  let read: EntityAccess[typeof $read];
  let write: EntityAccess[typeof $write];
  if (context.type === 'soa') {
    const schema = trait.schema as Schema;
    // Cold miss() keeps V8 from merging undefined with the returned snapshot, enabling scalar replacement.
    const locateRead =
      'var p = index >>> 10, o = index & 1023; if ((rows.table[p][o << 2] & rows.bit) === 0) return miss();';
    const locateWrite =
      'var p = index >>> 10, o = index & 1023; if ((rows.table[p][o << 2] & rows.bit) === 0) return;';
    read = createRowReader(schema, locateRead, mask, store);
    write = createRowSetter(schema, locateWrite, mask, store);
  } else if (context.type === 'aos') {
    const pages = store as unknown[][];
    read = (eid) =>
      (mask.table[eid >>> 10][(eid & 1023) << 2] & mask.bit) === 0
        ? undefined
        : pages[eid >>> 10][eid & 1023];
    // A trait the world moved here from the tables still has its table writer on the definition.
    if ((context.compiled.sparse ?? context).set === writeAoS) {
      write = (eid, value) => {
        if ((mask.table[eid >>> 10][(eid & 1023) << 2] & mask.bit) === 0) return;
        pages[eid >>> 10][eid & 1023] = value;
      };
    }
  }
  grantEntityAccess(trait, read, write);
  return store;
}

/**
 * Gives back the pages a world held in the stores its traits share with other worlds, so the
 * next owner of a page finds nothing of the last one.
 */
export function releaseSharedRecords(
  traits: Set<Trait>,
  instances: TraitInstanceArray,
  ownedPages: number[]
) {
  for (const trait of traits) {
    const shared: unknown = trait[$internal].sharedStore;
    if (shared === undefined) continue;
    const instance = instances[trait.id];
    if (instance === undefined || instance.store !== shared) continue;
    releaseStorePages(shared, ownedPages);
  }
}

/** A page past the end of a table was never put in, and writing there would leave a gap. */
function releaseTablePages(table: unknown[], pages: number[]) {
  for (const page of pages) if (page < table.length) table[page] = undefined;
}

/** Lets go of the pages of entity ids a store keeps for a world. */
export function releaseStorePages(store: unknown, pages: number[]) {
  if (Array.isArray(store)) releaseTablePages(store, pages);
  else {
    for (const key in store as Record<string, unknown[]>) {
      releaseTablePages((store as Record<string, unknown[]>)[key], pages);
    }
  }
}
