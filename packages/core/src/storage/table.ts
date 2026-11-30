import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { $internal } from '../internal';
import {
  createInitializer,
  createRowReader,
  createRowSetter,
  createRowWriter,
  createSchemaAccessors,
  storesDirectly,
} from './accessors';
import { createCursorCompiler } from './cursors';
import { createColumn, createRowClearFunction, growColumns } from './stores';
import type { ColumnSet, Schema, StoreType, TableAccessors } from './types';

/**
 * Accessors for a trait stored in tables. A trait's store holds one column per archetype for
 * each field, found by the archetype's id. Each accessor takes an entity id and reads where the
 * entity is, which is its archetype and its row there. The archetype places the row, so the
 * accessors here only read and write it. An archetype has columns only for its own traits, so an
 * entity that lacks the trait has no column for its archetype and a read answers undefined, with
 * no separate membership check. The value of a removed trait is not kept.
 */
export function createTableAccessors(schema: Schema, type: StoreType): TableAccessors {
  const initialize = createInitializer(schema);
  // A record that can be stored as it is needs no record made first.
  const direct = type === 'soa' && storesDirectly(schema, type);
  const init = (value: unknown) =>
    direct && (value === undefined || typeof value === 'object') ? value : initialize(value);
  // A schema trait finds its row inside the compiled accessor, so a read is one call. The index
  // it is given is the entity id, which the entity's page of rows turns into an archetype and a
  // row. Id 0 means the entity has no row, and the column there only stands in.
  const located =
    type === 'soa'
      ? createSchemaAccessors(
          schema,
          type,
          `var w = ctx.archetypes.rows[index >>> 10], s = (index & 1023) << 1, p = w[s], o = w[s + 1]; if (p === 0 || store.${Object.keys(schema)[0]}[p] === undefined) return;`
        )
      : undefined;
  return {
    // A table record is written by the move that places the row.
    add: () => {},
    get: located?.get ?? readRecord,
    getInto: located?.getInto ?? readRecord,
    set: located?.set ?? writeRecord,
    remove: () => {},
    cursor: type === 'soa' ? createCursorCompiler(schema) : undefined,
    rowAccessors: {
      clear: createRowClearFunction(schema),
      init,
      write: createRowWriter(schema),
    },
  };
}

/**
 * Reads a whole record by entity. A store of whole records has a column for an archetype only
 * when the archetype holds the trait. A tag has none and neither has an entity without a row.
 */
function readRecord(ctx: WorldContext, eid: number, store: unknown) {
  const rows = ctx.archetypes.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const column = rows[slot] === 0 ? undefined : (store as unknown[][])[rows[slot]];
  return column === undefined ? undefined : column[rows[slot + 1]];
}

/** Replaces a whole record by entity and reports whether it changed. */
function writeRecord(ctx: WorldContext, eid: number, store: unknown, value: unknown): boolean {
  const rows = ctx.archetypes.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const column = rows[slot] === 0 ? undefined : (store as unknown[][])[rows[slot]];
  if (column === undefined || column[rows[slot + 1]] === value) return false;
  column[rows[slot + 1]] = value;
  return true;
}

/** The columns of the traits given, in one list a row can be moved through. */
export function createColumnSet(traits: TraitInstance[]): ColumnSet {
  const columns: unknown[][][] = [];
  const strides: number[] = [];
  const clears: ColumnSet['clears'] = [];
  const clearStores: unknown[] = [];
  for (const member of traits) {
    const store = member.store;
    // A trait that stores whole records has one column, which is its store.
    if (Array.isArray(store)) {
      columns.push(store);
      strides.push(1);
    } else {
      const schema = member.schema as Record<string, unknown>;
      for (const key in store) {
        columns.push(store[key]);
        strides.push(Array.isArray(schema[key]) ? schema[key].length : 1);
      }
    }
    const clear = member.trait[$internal].rowAccessors!.clear;
    if (clear !== undefined) {
      clears.push(clear);
      clearStores.push(store);
    }
  }
  return { columns, strides, copy: ensureRowCopier(strides), clears, clearStores };
}

/** One copier per list of strides, shared by every column set whose columns have those widths. */
const rowCopiers = new Map<string, ColumnSet['copy']>();

/**
 * Compiles the copy of one row to another through a list of columns. Every column has a
 * statement of its own, so each sees only the kind of values that column holds.
 */
function ensureRowCopier(strides: number[]): ColumnSet['copy'] {
  const key = strides.join(',');
  let copier = rowCopiers.get(key);
  if (copier === undefined) {
    const body = strides.map((stride, k) => {
      const pair = `s = columns[${k}][fa]; d = columns[${k}][ta];`;
      if (stride === 1) return `${pair} d[t] = s[f];`;
      const elements = Array.from(
        { length: stride },
        (_, c) => `d[t * ${stride} + ${c}] = s[f * ${stride} + ${c}];`
      );
      return `${pair} ${elements.join(' ')}`;
    });
    copier = new Function(
      'columns',
      'fa',
      'f',
      'ta',
      't',
      `var s, d; ${body.join(' ')}`
    ) as ColumnSet['copy'];
    rowCopiers.set(key, copier);
  }
  return copier;
}

/**
 * Copies the columns two sets share from a row of one archetype to a row of another, for the
 * rare move that both adds and removes table traits. A trait's store serves every archetype, so
 * a shared column is the same list in both sets.
 */
export function copySharedRow(
  source: ColumnSet,
  target: ColumnSet,
  fromArchetype: number,
  from: number,
  toArchetype: number,
  to: number
) {
  const { columns, strides } = source;
  for (let k = 0; k < columns.length; k++) {
    if (!target.columns.includes(columns[k])) continue;
    const read = columns[k][fromArchetype];
    const write = columns[k][toArchetype];
    const stride = strides[k];
    for (let c = 0; c < stride; c++) write[to * stride + c] = read[from * stride + c];
  }
}

/**
 * A store for a table trait in a space that has a number of archetype ids. Every list in it is as
 * long as the space, filled with undefined where the trait has no column. A list that was only
 * written where the trait is held would turn into a slow one once an id lay far past its end.
 * Id 0 gets a column of one row, which a walk binds for an entity that lacks the trait.
 */
export function createTableStore(trait: Trait, ids: number): unknown {
  const store = trait[$internal].createStore() as unknown[] | Record<string, unknown[]>;
  if (Array.isArray(store)) store.push([]);
  else for (const key in store) store[key].push(createColumn(trait.schema[key], 1));
  for (let id = 1; id < ids; id++) padTableStore(store);
  return store;
}

/** Makes room in a table trait's store for one more archetype id. */
export function padTableStore(store: unknown) {
  if (Array.isArray(store)) store.push(undefined);
  else for (const key in store as Record<string, unknown[]>) (store as any)[key].push(undefined);
}

/** Lets go of a table trait's columns for an archetype whose id is given back. */
export function dropColumns(store: unknown, archetype: number) {
  if (Array.isArray(store)) store[archetype] = undefined;
  else
    for (const key in store as Record<string, unknown[]>) (store as any)[key][archetype] = undefined;
}

/**
 * Source that finds an entity's archetype and row in the rows of a space. A reader or writer
 * built around it returns early when the entity has no row or its archetype lacks the trait.
 */
function locateByEntity(schema: Schema): string {
  return `var w = rows[index >>> 10], s = (index & 1023) << 1, p = w[s], o = w[s + 1]; if (p === 0 || store.${Object.keys(schema)[0]}[p] === undefined) return;`;
}

/**
 * A reader of a table trait's record by entity id alone. It is compiled around the rows and the
 * store of a space, so it needs neither the world nor the trait's instance. Undefined for a tag.
 */
export function createEntityReader(
  trait: Trait,
  rows: Uint32Array[],
  store: unknown
): ((eid: number, out?: Record<string, unknown>) => unknown) | undefined {
  const schema = trait.schema as Schema;
  const type = trait[$internal].type;
  if (type === 'tag') return undefined;
  if (type === 'aos') {
    return (eid) => {
      const where = rows[eid >>> 10];
      const slot = (eid & 1023) << 1;
      const column = where[slot] === 0 ? undefined : (store as unknown[][])[where[slot]];
      return column === undefined ? undefined : column[where[slot + 1]];
    };
  }
  return createRowReader(schema, locateByEntity(schema), rows, store);
}

/**
 * A writer of a table trait's record by entity id alone, which returns whether a value changed
 * and writes nothing for an entity that lacks the trait. Undefined for a tag.
 */
export function createEntityWriter(
  trait: Trait,
  rows: Uint32Array[],
  store: unknown
): ((eid: number, value: unknown) => boolean | undefined) | undefined {
  const schema = trait.schema as Schema;
  const type = trait[$internal].type;
  if (type === 'tag') return undefined;
  if (type === 'aos') {
    return (eid, value) => {
      const where = rows[eid >>> 10];
      const slot = (eid & 1023) << 1;
      const column = where[slot] === 0 ? undefined : (store as unknown[][])[where[slot]];
      if (column === undefined || column[where[slot + 1]] === value) return false;
      column[where[slot + 1]] = value;
      return true;
    };
  }
  return createRowSetter(schema, locateByEntity(schema), rows, store);
}

/** Gives a table trait its columns for an archetype, with room for a number of rows. */
export function allocateColumns(instance: TraitInstance, archetype: number, capacity: number) {
  const store = instance.store;
  if (Array.isArray(store)) store[archetype] = [];
  else
    for (const key in store)
      store[key][archetype] = createColumn(
        (instance.schema as Record<string, unknown>)[key],
        capacity
      );
}

/**
 * Extends a table trait's columns for an archetype to more rows. The columns keep their identity
 * and the engine grows their storage in place.
 */
export function growArchetypeColumns(instance: TraitInstance, archetype: number, capacity: number) {
  const store = instance.store;
  if (Array.isArray(store)) return;
  growColumns(instance.schema as Record<string, unknown>, store, archetype, capacity);
}
