import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { compileRowLookup, readArchetypeId, readRow } from '../archetype/row-pages';
import { $internal } from '../internal';
import {
  createInitializer,
  createRowReader,
  createRowSetter,
  createRowWriter,
  createLocatedAccessors,
  storesDirectly,
} from './accessors';
import { createCursorCompiler } from './cursors';
import { createColumn, createRowClearFunction, growColumns } from './stores';
import type { ColumnSet, RowAccessors, Schema, StoreType, TableAccessors } from './types';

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
  // row.
  const located =
    type === 'soa'
      ? createLocatedAccessors(schema, locateByEntity(schema, 'ctx.archetypes.rows'))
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
      given: undefined,
    },
  };
}

/**
 * Reads a whole record by entity. A store of whole records has a column for an archetype only
 * when the archetype holds the trait. A tag has none and neither has an entity without a row.
 */
function readRecord(ctx: WorldContext, eid: number, store: unknown) {
  return readRecordIn(ctx.archetypes.rows, eid, store);
}

/** The same read against the row pages of a space. */
function readRecordIn(rows: Uint32Array[], eid: number, store: unknown) {
  const id = readArchetypeId(rows, eid);
  const column = id === 0 ? undefined : (store as unknown[][])[id];
  return column === undefined ? undefined : column[readRow(rows, eid)];
}

/** Replaces a whole record by entity and reports whether it changed. */
function writeRecord(ctx: WorldContext, eid: number, store: unknown, value: unknown): boolean {
  return writeRecordIn(ctx.archetypes.rows, eid, store, value);
}

/** The same write against the row pages of a space. */
function writeRecordIn(rows: Uint32Array[], eid: number, store: unknown, value: unknown): boolean {
  const id = readArchetypeId(rows, eid);
  const column = id === 0 ? undefined : (store as unknown[][])[id];
  if (column === undefined) return false;
  const row = readRow(rows, eid);
  if (column[row] === value) return false;
  column[row] = value;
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
  return {
    columns,
    strides,
    copy: ensureRowCopier(strides),
    clears,
    clearStores,
    fill: undefined,
  };
}

/**
 * The fill of an archetype's column set, which writes a new row whole. It is compiled the first
 * time an entity is born into the archetype.
 */
export /* @inline */ function ensureRowFill(
  set: ColumnSet,
  traits: TraitInstance[],
  archetype: number
): (row: number) => void {
  return set.fill ?? compileRowFill(set, traits, archetype);
}

/**
 * Hands a trait the value a spawn gave it, for the fill of the row being born to take. A tag
 * stores nothing and null stands for no value, so neither is kept.
 */
export /* @inline */ function giveRowValue(accessors: RowAccessors, value: unknown) {
  if (value != null && accessors.write !== undefined) accessors.given = value;
}

/**
 * Compiles the fill for an archetype whose traits all store plain values. Each field has a
 * statement of its own that names its column and its default. A column keeps its identity for the
 * life of its archetype, so the fill holds the columns themselves. A trait that was handed a
 * value takes each field from it and the default for a field it leaves out. Every value is taken
 * off its trait before a field of any is read, since reading one can run a getter, which must
 * find nothing waiting.
 */
export function compileRowFill(
  set: ColumnSet,
  traits: TraitInstance[],
  archetype: number
): (row: number) => void {
  const columns: unknown[] = [];
  const defaults: unknown[] = [];
  const accessors: RowAccessors[] = [];
  const binds: string[] = [];
  const takes: string[] = [];
  const writes: string[] = [];
  for (const member of traits) {
    const store = member.store as Record<string, unknown[][]>;
    const schema = member.schema as Record<string, unknown>;
    const t = accessors.length;
    const plain: string[] = [];
    const taken: string[] = [];
    for (const key in store) {
      const k = columns.length;
      columns.push(store[key][archetype]);
      defaults.push(schema[key]);
      binds.push(`var c${k} = c[${k}], d${k} = d[${k}];`);
      plain.push(`c${k}[row] = d${k};`);
      taken.push(`c${k}[row] = '${key}' in v${t} ? v${t}.${key} : d${k};`);
    }
    // A tag stores nothing.
    if (plain.length === 0) continue;
    accessors.push(member.trait[$internal].rowAccessors!);
    binds.push(`var a${t} = a[${t}];`);
    takes.push(`var v${t} = a${t}.given; if (v${t} !== undefined) a${t}.given = undefined;`);
    writes.push(`if (v${t} === undefined) { ${plain.join(' ')} } else { ${taken.join(' ')} }`);
  }
  return (set.fill = new Function(
    'c',
    'd',
    'a',
    `${binds.join(' ')} return function (row) { ${takes.join(' ')} ${writes.join(' ')} };`
  )(columns, defaults, accessors));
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
 * Source that finds an entity's archetype and row in the rows of a space, which the expression
 * given names. A reader or writer built around it returns early when the entity is not placed or
 * its archetype lacks the trait.
 */
function locateByEntity(schema: Schema, rows = 'rows'): string {
  return `${compileRowLookup(rows)} if (p === 0 || store.${Object.keys(schema)[0]}[p] === undefined) return;`;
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
  if (type === 'aos') return (eid) => readRecordIn(rows, eid, store);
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
  if (type === 'aos') return (eid, value) => writeRecordIn(rows, eid, store, value);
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
