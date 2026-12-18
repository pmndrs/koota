import { compileRowLookup, readArchetypeId, readRow } from '../archetype/row-pages';
import {
  $held,
  $internal,
  $movedRead,
  $movedSparse,
  $movedWrite,
  $read,
  $sparse,
  $write,
} from '../internal';
import type { Trait } from '../trait/types';
import { createRowReader, createRowSetter } from './accessors';
import { fieldPages } from './stores';
import type { EntityAccess, Schema } from './types';

/**
 * Access to a trait's record by entity id alone, for the worlds that share entity ids. Every
 * registered trait receives the same four properties in the same order (Map M1) so entity
 * methods see one hidden class and V8 keeps constant-field tracking on every slot. When a table
 * trait later promotes to sparse storage, its sparse slots are added on separate moved symbols
 * (Map M2) instead of overwriting the M1 slots, preserving constant-field tracking on all
 * unpromoted traits while letting promoted traits inline directly without indirection. A trait
 * that returns to the tables turns its moved flag false, and its M1 slots serve again.
 */

export function grantTableAccess(trait: Trait, rows: Uint32Array[], store: unknown, held: boolean[]) {
  const context = trait[$internal];
  const access = trait as EntityAccess;
  let read: EntityAccess[typeof $read];
  let write: EntityAccess[typeof $write];
  if (context.type === 'aos') {
    read = (eid) => readRecordIn(rows, eid, store);
    write = (eid, value) => writeRecordIn(rows, eid, store, value);
  } else if (context.type === 'soa') {
    const schema = trait.schema as Schema;
    const locate = (miss: string) =>
      `${compileRowLookup('rows')} if (p === 0 || s0[p] === undefined) ${miss}`;
    read = createRowReader(schema, locate('return miss();'), rows, store);
    write = createRowSetter(schema, locate('return;'), rows, store);
    for (const columns of context.fieldColumns) columns.tables = fieldPages(store, columns.key);
  }
  access[$read] = read;
  access[$write] = write;
  access[$held] = held;
  // Table adds and removes fall through to addOneTrait/removeOneTrait so entity.add/remove only
  // inline sparse operations and never spend TurboFan budget on dead table branches after promotion.
  access[$sparse] = undefined;
}

/**
 * Gives a trait stored by entity id its shared access. A trait born sparse takes the unified M1
 * layout. One promoted from tables transitions to M2 by adding the moved symbols once.
 */
export function grantEntityAccess(
  trait: Trait,
  read: EntityAccess[typeof $read],
  write: EntityAccess[typeof $write]
) {
  const access = trait as EntityAccess;
  const plain = trait[$internal].kind === 'trait';
  if (access[$held] === undefined) {
    access[$read] = read;
    access[$write] = write;
    access[$held] = undefined;
    access[$sparse] = plain ? true : undefined;
  } else {
    access[$movedRead] = read;
    access[$movedWrite] = write;
    access[$movedSparse] = plain ? true : undefined;
  }
}

/**
 * Says whether a trait that once left the tables is away from them now. Its first reader, writer
 * and list of archetypes were never replaced and find its rows again when it is back, and its
 * moved reader and writer go on finding the one store it keeps by entity id. So only the moved
 * flag is ever written, and the trait keeps its hidden class and V8 goes on folding the readers
 * and writers of every trait. A flag written a second time is read on each call from then on,
 * for the traits that have one.
 */
export function moveEntityAccess(trait: Trait, away: boolean) {
  const access = trait as EntityAccess;
  if (access[$movedSparse] === !away) access[$movedSparse] = away;
}

/** Resolves a callback passed to set by reading the current record from shared access. */
export function resolveSharedSetValue(
  trait: EntityAccess,
  eid: number,
  callback: (previous: unknown) => unknown
): unknown {
  const moved = trait[$movedRead];
  return callback(
    moved !== undefined && trait[$movedSparse] === true
      ? moved(eid, undefined)
      : trait[$read]!(eid, undefined)
  );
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

/** Replaces a whole record by entity. */
export function writeRecordIn(
  rows: Uint32Array[],
  eid: number,
  store: unknown,
  value: unknown
): void {
  const id = readArchetypeId(rows, eid);
  const column = id === 0 ? undefined : (store as unknown[][])[id];
  if (column === undefined) return;
  column[readRow(rows, eid)] = value;
}
