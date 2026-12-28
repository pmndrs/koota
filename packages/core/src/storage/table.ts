import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { compileRowLookup } from '../archetype/row-pages';
import { compileFunction } from '../compile-function';
import { $internal } from '../internal';
import { createInitializer, createRowWriter, createLocatedAccessors, noop } from './accessors';
import { createCursorCompiler } from './cursors';
import { fieldDefault, NumericField } from './numeric';
import { $pages, createColumn, createRowClearFunction, growColumns, type PageCache } from './stores';
import { readRecordIn, writeRecordIn } from './entity-access';
import type { Column, ColumnSet, Schema, StoreType, TableAccessors } from './types';

/**
 * Accessors for a trait stored in tables. A trait's store holds one column per archetype for
 * each field, found by the archetype's id. Each accessor takes an entity id and reads where the
 * entity is, which is its archetype and its row there. The archetype places the row, so the
 * accessors here only read and write it. An archetype has columns only for its own traits, so an
 * entity that lacks the trait has no column for its archetype and a read answers undefined, with
 * no separate membership check. The value of a removed trait is not kept.
 */
export function createTableAccessors(schema: Schema, type: StoreType): TableAccessors {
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
    remove: noop,
    cursor: type === 'soa' ? createCursorCompiler(schema, true) : undefined,
    rowAccessors: {
      clear: createRowClearFunction(schema),
      init: createInitializer(schema),
      write: createRowWriter(schema),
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

/** Replaces a whole record by entity. */
function writeRecord(ctx: WorldContext, eid: number, store: unknown, value: unknown): void {
  writeRecordIn(ctx.archetypes.rows, eid, store, value);
}

/** Shared empty column set for archetypes with no stored fields (root and tag-only archetypes). */
const EMPTY_COLUMN_SET: ColumnSet = {
  columns: [],
  strides: [],
  starts: [],
  copy: noop,
  swap: noop,
  clears: [],
  clearStores: [],
  fillDefaults: undefined,
  layout: '',
};

/** How many elements a field takes in its column, which is more than one only for a tuple. */
export function getFieldStride(field: unknown): number {
  const value = fieldDefault(field);
  return Array.isArray(value) ? value.length : 1;
}

/** The part a field has in the key of a compiled layout: the kind of its array and its stride. */
function describeField(field: unknown, stride: number): string {
  return (field instanceof NumericField ? field.array.name : '') + stride + ',';
}

/** The columns of the traits given, in one list a row can be moved through. */
export function createColumnSet(traits: TraitInstance[]): ColumnSet {
  const columns: Column[][] = [];
  const strides: number[] = [];
  const starts: number[] = [];
  let layout = '';
  const clears: ColumnSet['clears'] = [];
  const clearStores: unknown[] = [];
  for (const member of traits) {
    const store = member.store;
    starts.push(columns.length);
    // A trait that stores whole records has one column, which is its store.
    if (Array.isArray(store)) {
      columns.push(store);
      strides.push(1);
      layout += '1,';
    } else {
      const schema = member.schema as Record<string, unknown>;
      for (const key in store) {
        columns.push(store[key]);
        const stride = getFieldStride(schema[key]);
        strides.push(stride);
        layout += describeField(schema[key], stride);
      }
    }
    const clear = member.context.rowAccessors!.clear;
    if (clear !== undefined) {
      clears.push(clear);
      clearStores.push(store);
    }
  }
  if (columns.length === 0) return EMPTY_COLUMN_SET;
  return {
    columns,
    strides,
    starts,
    copy: ensureRowCopier(strides, layout),
    swap: undefined,
    clears,
    clearStores,
    fillDefaults: undefined,
    layout,
  };
}

/** Compiled once per table to fill a row with the constant defaults of its traits. */
export /* @inline */ function ensureRowFillDefaults(
  set: ColumnSet,
  traits: TraitInstance[],
  archetype: number
): (row: number) => void {
  return set.fillDefaults ?? compileRowFillDefaults(set, traits, archetype);
}

/** Keep distinct generated sources for layouts with different array kinds so V8 can specialize each. */
const fillDefaultFactories = new Map<
  string,
  (columns: unknown[], defaults: unknown[]) => (row: number) => void
>();

function ensureFillDefaultFactory(strides: number[], key: string) {
  let factory = fillDefaultFactories.get(key);
  if (factory === undefined) {
    const binds: string[] = [];
    const writes: string[] = [];
    for (let k = 0; k < strides.length; k++) {
      const stride = strides[k];
      if (stride === 1) {
        binds.push(`var c${k} = c[${k}], d${k} = d[${k}];`);
        writes.push(`c${k}[row] = d${k};`);
      } else {
        const elems = Array.from({ length: stride }, (_, i) => `d${k}_${i} = t${k}[${i}]`).join(', ');
        binds.push(`var c${k} = c[${k}], t${k} = d[${k}], ${elems};`);
        writes.push(
          `var b${k} = row * ${stride}; ${Array.from({ length: stride }, (_, i) => `c${k}[b${k} + ${i}] = d${k}_${i};`).join(' ')}`
        );
      }
    }
    factory = compileFunction(
      'c',
      'd',
      `// ${key}\n${binds.join(' ')} return function (row) { ${writes.join(' ')} };`
    ) as (columns: unknown[], defaults: unknown[]) => (row: number) => void;
    fillDefaultFactories.set(key, factory);
  }
  return factory;
}

/** Binds the fill for an archetype. A trait without constant defaults is written by its spawn. */
export function compileRowFillDefaults(
  set: ColumnSet,
  traits: TraitInstance[],
  archetype: number
): (row: number) => void {
  const columns: unknown[] = [];
  const defaults: unknown[] = [];
  const strides: number[] = [];
  let layout = '';
  for (const member of traits) {
    if (!member.context.direct) continue;
    const store = member.store as Record<string, Column[]>;
    const schema = member.schema as Record<string, unknown>;
    for (const key in store) {
      columns.push(store[key][archetype]);
      const value = fieldDefault(schema[key]);
      const stride = getFieldStride(schema[key]);
      defaults.push(Array.isArray(value) && stride === 1 ? value[0] : value);
      strides.push(stride);
      layout += describeField(schema[key], stride);
    }
  }
  return (set.fillDefaults = ensureFillDefaultFactory(strides, layout)(columns, defaults));
}

/** Fills the rows from first to end with the constant defaults of their traits, by column. */
export function fillDefaultRows(
  traits: TraitInstance[],
  archetype: number,
  first: number,
  end: number
) {
  for (const { schema, store } of traits) {
    for (const key in store as Record<string, Column[]>) {
      const column = (store as Record<string, Column[]>)[key][archetype];
      fillColumn(column, fieldDefault((schema as Record<string, unknown>)[key]), first, end);
    }
  }
}

/** Fills the rows from first to end of a column with a default, which is an array for a tuple. */
export function fillColumn(column: Column, value: unknown, first: number, end: number) {
  const elements = Array.isArray(value) ? value : [value];
  const stride = elements.length;
  if (elements.every((element) => Object.is(element, elements[0]))) {
    column.fill(elements[0] as never, first * stride, end * stride);
    return;
  }
  for (let c = 0; c < stride; c++) {
    const element = elements[c];
    for (let i = first * stride + c; i < end * stride; i += stride) column[i] = element;
  }
}

/** One copier and swapper source per column layout. */
const rowCopiers = new Map<string, ColumnSet['copy']>();
const rowSwapperFactories = new Map<
  string,
  (columns: Column[][], archetype: number) => (from: number, to: number) => void
>();

/**
 * Compiles the copy of one row to another through a list of columns. Every column has a
 * statement of its own, so each sees only the kind of values that column holds.
 */
function ensureRowCopier(strides: number[], key: string): ColumnSet['copy'] {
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
    copier = compileFunction(
      'columns',
      'fa',
      'f',
      'ta',
      't',
      `// ${key}\nvar s, d; ${body.join(' ')}`
    ) as ColumnSet['copy'];
    rowCopiers.set(key, copier);
  }
  return copier;
}

/**
 * Binds the copy of one row to another within an archetype, for the last row that fills a vacated
 * one. It holds the archetype's columns as the default fill does.
 */
export function compileRowSwap(set: ColumnSet, archetype: number) {
  const { columns, strides } = set;
  const key = set.layout;
  let factory = rowSwapperFactories.get(key);
  if (factory === undefined) {
    const binds = strides.map((_, k) => `var c${k} = columns[${k}][archetype];`);
    const body = strides.map((stride, k) =>
      Array.from({ length: stride }, (_, i) =>
        stride === 1
          ? `c${k}[t] = c${k}[f];`
          : `c${k}[t * ${stride} + ${i}] = c${k}[f * ${stride} + ${i}];`
      ).join(' ')
    );
    factory = compileFunction(
      'columns',
      'archetype',
      `// ${key}\n${binds.join(' ')} return function (f, t) { ${body.join(' ')} };`
    ) as (columns: Column[][], archetype: number) => (from: number, to: number) => void;
    rowSwapperFactories.set(key, factory);
  }
  return (set.swap = factory(columns, archetype));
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

type TableStore = Record<string, (Column | undefined)[]> & PageCache;

/**
 * A store for a table trait in a space that has a number of archetype ids. Every list in it is as
 * long as the space, filled with undefined where the trait has no column. A list that was only
 * written where the trait is held would turn into a slow one once an id lay far past its end.
 * Id 0 gets a column of one row, which a walk binds for an entity that lacks the trait.
 */
export function createTableStore(trait: Trait, ids: number): unknown {
  const store = trait[$internal].createStore() as unknown[] | TableStore;
  if (Array.isArray(store)) store.push([]);
  else {
    for (const key in store) store[key].push(createColumn(trait.schema[key], 1));
    store[$pages] = [undefined];
  }
  for (let id = 1; id < ids; id++) padTableStore(store);
  return store;
}

/** Makes room in a table trait's store for one more archetype id. */
export function padTableStore(store: unknown) {
  if (Array.isArray(store)) store.push(undefined);
  else {
    const fields = store as TableStore;
    for (const key in fields) fields[key].push(undefined);
    fields[$pages]?.push(undefined);
  }
}

/** Lets go of a table trait's columns for an archetype whose id is given back. */
export function dropColumns(store: unknown, archetype: number) {
  if (Array.isArray(store)) store[archetype] = undefined;
  else {
    const fields = store as TableStore;
    for (const key in fields) fields[key][archetype] = undefined;
    const pages = fields[$pages];
    if (pages) pages[archetype] = undefined;
  }
}

/**
 * Source that finds an entity's archetype and row in the rows of a space, which the expression
 * given names. A reader or writer built around it returns early when the entity is not placed or
 * its archetype lacks the trait.
 */
function locateByEntity(schema: Schema, rows: string): string {
  return `${compileRowLookup(rows)} if (p === 0 || store.${Object.keys(schema)[0]}[p] === undefined) return;`;
}

/**
 * Gives a table trait its columns for an archetype, with room for a number of rows. The slot is
 * where the trait's first column sits among the columns of the archetype.
 */
export function allocateColumns(
  instance: TraitInstance,
  archetype: number,
  capacity: number,
  slot: number
) {
  const store = instance.store;
  if (Array.isArray(store)) store[archetype] = [];
  else {
    const schema = instance.schema as Record<string, unknown>;
    for (const key in store) store[key][archetype] = createColumn(schema[key], capacity, slot++);
  }
}

/**
 * Extends a table trait's columns and reports whether the row fills need new bindings.
 */
export function growArchetypeColumns(
  instance: TraitInstance,
  archetype: number,
  capacity: number,
  slot: number
) {
  const store = instance.store;
  if (Array.isArray(store)) return;
  return growColumns(instance.schema as Record<string, unknown>, store, archetype, capacity, slot);
}
