import { compileRowLookup, readArchetypeId, readRow } from '../archetype/row-pages';
import { $held, $internal, $read, $write } from '../internal';
import type { Trait } from '../trait/types';
import { createRowReader, createRowSetter } from './accessors';
import type { EntityAccess, MovedAccess, Schema } from './types';

/**
 * Access to a trait's record by entity id alone, for the worlds that share entity ids. An entity
 * method has the entity and the trait and no world, so the trait itself carries a reader, a
 * writer and, while it is stored in tables, the list of archetypes that hold it. Each is written
 * once. Code that names a trait then reads them as constants, which is what lets the reader
 * compile into the caller. This file is the only one that writes them.
 */

/**
 * Gives a table trait its access: a reader and a writer that find the entity's row in the rows
 * given, and the list of archetypes that hold the trait. A tag stores nothing and gets the list
 * alone. `moved` is where a trait that later leaves the tables is reached. The writer asks it
 * first, so a write to such a trait looks for no row. The reader asks only when it finds no row.
 * A second way out ahead of the record it makes would have V8 keep that record on the heap in
 * every caller, where it now never leaves the registers.
 */
export function grantTableAccess(trait: Trait, rows: Uint32Array[], store: unknown, held: boolean[]) {
  const context = trait[$internal] as { moved: MovedAccess | undefined; type: string };
  const moved: MovedAccess = (context.moved = { read: null, write: null });
  const access = trait as EntityAccess;
  if (context.type === 'aos') {
    access[$read] = (eid, out) =>
      moved.read === null ? readRecordIn(rows, eid, store) : moved.read(eid, out);
    access[$write] = (eid, value) =>
      moved.write === null ? writeRecordIn(rows, eid, store, value) : moved.write(eid, value);
  } else if (context.type === 'soa') {
    const schema = trait.schema as Schema;
    const first = Object.keys(schema)[0];
    const locate = (miss: string) =>
      `${compileRowLookup('rows')} if (p === 0 || store.${first}[p] === undefined) ${miss}`;
    access[$read] = createRowReader(
      schema,
      locate('return moved.read === null ? undefined : moved.read(index, out);'),
      rows,
      store,
      moved
    );
    access[$write] = createRowSetter(
      schema,
      `if (moved.write !== null) return moved.write(index, value); ${locate('return;')}`,
      rows,
      store,
      moved
    );
  }
  access[$held] = held;
}

/**
 * Gives a trait stored by entity id its reader and writer. They go on the trait itself, unless it
 * was given table access before. Then the trait keeps what it has and the two are where its first
 * reader and writer go on to.
 */
export function grantEntityAccess(
  trait: Trait,
  read: NonNullable<MovedAccess['read']>,
  write: NonNullable<MovedAccess['write']>
) {
  const moved = trait[$internal].moved;
  if (moved !== undefined) {
    moved.read = read;
    moved.write = write;
  } else {
    (trait as EntityAccess)[$read] = read;
    (trait as EntityAccess)[$write] = write;
  }
}

/**
 * Ends a trait's table access once it has left the tables. Its stores there and its list of
 * archetypes are emptied, so the reader, the writer and the list find no row for any entity and
 * every access goes on to where the trait is stored now.
 */
export function revokeTableAccess(trait: Trait, stores: unknown[]) {
  for (let i = 0; i < stores.length; i++) {
    const store = stores[i];
    if (Array.isArray(store)) store.fill(undefined);
    else for (const key in store as Record<string, unknown[]>) (store as any)[key].fill(undefined);
  }
  (trait as EntityAccess)[$held]?.fill(false);
}

/**
 * Reads a whole record by entity from the row pages of a space. A store of whole records has a
 * column for an archetype only when the archetype holds the trait.
 */
export function readRecordIn(rows: Uint32Array[], eid: number, store: unknown) {
  const id = readArchetypeId(rows, eid);
  const column = id === 0 ? undefined : (store as unknown[][])[id];
  return column === undefined ? undefined : column[readRow(rows, eid)];
}

/** Replaces a whole record by entity and reports whether it changed. */
export function writeRecordIn(
  rows: Uint32Array[],
  eid: number,
  store: unknown,
  value: unknown
): boolean {
  const id = readArchetypeId(rows, eid);
  const column = id === 0 ? undefined : (store as unknown[][])[id];
  if (column === undefined) return false;
  const row = readRow(rows, eid);
  if (column[row] === value) return false;
  column[row] = value;
  return true;
}
