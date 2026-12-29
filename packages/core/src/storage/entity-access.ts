import {
  compileRowLookup,
  readArchetypeId,
  readRow,
  type EntityRows,
} from '../archetype/entity-rows';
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
import type { EntityAccess, Schema } from './types';

/**
 * Access to a trait's record by entity id alone, for the worlds that share entity ids. Every
 * registered trait receives the same four properties in the same order (Map M1) so entity
 * methods see one hidden class and V8 keeps constant-field tracking on every slot. Each world
 * chooses where it stores a trait, so the first world to store a table trait by entity id adds
 * the trait's sparse slots on separate moved symbols (Map M2). No slot is written again. A
 * trait with moved slots is read where its entity holds it: by entity id when the entity's mask
 * has the trait's bit, and from the tables otherwise.
 */

export function grantTableAccess(trait: Trait, rows: EntityRows, store: unknown, held: boolean[]) {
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
  }
  (context as { tableStore: unknown }).tableStore = store;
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
 * Resolves a callback passed to set by reading the current record from shared access. The
 * caller says whether the entity's world keeps the trait in tables.
 */
export function resolveSharedSetValue(
  trait: EntityAccess,
  eid: number,
  inTables: boolean,
  callback: (previous: unknown) => unknown
): unknown {
  const moved = trait[$movedRead];
  return callback(
    moved !== undefined && !inTables ? moved(eid, undefined) : trait[$read]!(eid, undefined)
  );
}

/**
 * Reads a whole record by entity from the rows of a space. A store of whole records has a
 * column for an archetype only when the archetype holds the trait.
 */
export function readRecordIn(rows: EntityRows, eid: number, store: unknown) {
  const id = readArchetypeId(rows, eid);
  const column = id === 0 ? undefined : (store as unknown[][])[id];
  return column === undefined ? undefined : column[readRow(rows, eid)];
}

/** Replaces a whole record by entity. */
export function writeRecordIn(rows: EntityRows, eid: number, store: unknown, value: unknown): void {
  const id = readArchetypeId(rows, eid);
  const column = id === 0 ? undefined : (store as unknown[][])[id];
  if (column === undefined) return;
  column[readRow(rows, eid)] = value;
}
