import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { compileRowLookup } from '../archetype/row-pages';
import { $internal } from '../internal';
import {
  createInitializer,
  createRowWriter,
  createLocatedAccessors,
  noop,
  storesDirectly,
} from './accessors';
import { createCursorCompiler } from './cursors';
import { fieldDefault, NumericField } from './numeric';
import { $pages, createColumn, createRowClearFunction, growColumns, type PageCache } from './stores';
import { readRecordIn, writeRecordIn } from './entity-access';
import type { Column, ColumnSet, RowAccessors, Schema, StoreType, TableAccessors } from './types';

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
    remove: noop,
    cursor: type === 'soa' ? createCursorCompiler(schema, true) : undefined,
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

/** Replaces a whole record by entity. */
function writeRecord(ctx: WorldContext, eid: number, store: unknown, value: unknown): void {
  writeRecordIn(ctx.archetypes.rows, eid, store, value);
}

/** Shared empty column set for archetypes with no stored fields (root and tag-only archetypes). */
const EMPTY_COLUMN_SET: ColumnSet = {
  columns: [],
  strides: [],
  layout: '',
  rebindFill: undefined,
  copy: noop,
  swap: noop,
  clears: [],
  clearStores: [],
  fill: undefined,
  fillDefaults: undefined,
};

/** The columns of the traits given, in one list a row can be moved through. */
export function createColumnSet(traits: TraitInstance[]): ColumnSet {
  const columns: Column[][] = [];
  const strides: number[] = [];
  let layout = '';
  const clears: ColumnSet['clears'] = [];
  const clearStores: unknown[] = [];
  for (const member of traits) {
    const store = member.store;
    // A trait that stores whole records has one column, which is its store.
    if (Array.isArray(store)) {
      columns.push(store);
      strides.push(1);
      layout += '1,';
    } else {
      const schema = member.schema as Record<string, unknown>;
      for (const key in store) {
        columns.push(store[key]);
        const field = schema[key];
        const value = fieldDefault(field);
        const stride = Array.isArray(value) ? value.length : 1;
        strides.push(stride);
        layout += (field instanceof NumericField ? field.array.name : '') + stride + ',';
      }
    }
    const clear = member.trait[$internal].rowAccessors!.clear;
    if (clear !== undefined) {
      clears.push(clear);
      clearStores.push(store);
    }
  }
  if (columns.length === 0) return EMPTY_COLUMN_SET;
  return {
    columns,
    strides,
    layout,
    rebindFill: undefined,
    copy: ensureRowCopier(strides, layout),
    swap: ensureRowSwapper(strides, layout),
    clears,
    clearStores,
    fill: undefined,
    fillDefaults: undefined,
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
 * The default-only fill of an archetype's column set, used when a spawn passes no trait values.
 * Skips reading or branching on rowAccessors.given.
 */
export /* @inline */ function ensureRowFillDefaults(
  set: ColumnSet,
  traits: TraitInstance[],
  archetype: number
): (row: number) => void {
  return set.fillDefaults ?? compileRowFillDefaults(set, traits, archetype);
}

/**
 * Hands a trait the value a spawn gave it, for the fill of the row being born to take. A trait
 * that is not stored in tables has no row, a tag stores nothing and null stands for no value, so
 * none of them is kept.
 */
export /* @inline */ function giveRowValue(accessors: RowAccessors | undefined, value: unknown) {
  if (accessors !== undefined && value != null && accessors.write !== undefined) {
    accessors.given = value;
  }
}

/**
 * Compiles the fill for an archetype whose traits all store plain values. Each field has a
 * statement of its own that names its column and its default. The fill holds the columns
 * themselves until a typed column grows. A trait takes each field from its supplied value or
 * uses the default for a field it leaves out. Every value is taken
 * off its trait before a field of any is read, since reading one can run a getter, which must
 * find nothing waiting.
 */
export function compileRowFill(
  set: ColumnSet,
  traits: TraitInstance[],
  archetype: number
): (row: number) => void {
  if (set.rebindFill) return (set.fill = set.rebindFill());
  const columns: unknown[] = [];
  const defaults: unknown[] = [];
  const accessors: RowAccessors[] = [];
  let typed = false;
  const binds: string[] = [];
  const takes: string[] = [];
  const writes: string[] = [];
  for (const member of traits) {
    const store = member.store as Record<string, Column[]>;
    const schema = member.schema as Record<string, unknown>;
    const t = accessors.length;
    const plain: string[] = [];
    const taken: string[] = [];
    for (const key in store) {
      const k = columns.length;
      const def = fieldDefault(schema[key]);
      if (schema[key] instanceof NumericField) typed = true;
      columns.push(store[key][archetype]);
      defaults.push(def);
      if (Array.isArray(def)) {
        const stride = def.length;
        const elems = Array.from({ length: stride }, (_, i) => `d${k}_${i} = d${k}[${i}]`).join(', ');
        binds.push(`var c${k} = c[${k}], d${k} = d[${k}], ${elems};`);
        plain.push(
          `var b${k} = row * ${stride}; ${Array.from({ length: stride }, (_, i) => `c${k}[b${k} + ${i}] = d${k}_${i};`).join(' ')}`
        );
        taken.push(
          `var b${k} = row * ${stride}, u${k} = '${key}' in v${t} ? v${t}.${key} : d${k}; ${Array.from({ length: stride }, (_, i) => `c${k}[b${k} + ${i}] = u${k}[${i}];`).join(' ')}`
        );
      } else {
        binds.push(`var c${k} = c[${k}], d${k} = d[${k}];`);
        plain.push(`c${k}[row] = d${k};`);
        taken.push(`c${k}[row] = '${key}' in v${t} ? v${t}.${key} : d${k};`);
      }
    }
    // A tag stores nothing.
    if (plain.length === 0) continue;
    accessors.push(member.trait[$internal].rowAccessors!);
    binds.push(`var a${t} = a[${t}];`);
    takes.push(`var v${t} = a${t}.given; if (v${t} !== undefined) a${t}.given = undefined;`);
    writes.push(`if (v${t} === undefined) { ${plain.join(' ')} } else { ${taken.join(' ')} }`);
  }
  const factory = new Function(
    'c',
    'd',
    'a',
    `// ${set.layout}
    ${binds.join(' ')} return function (row) { ${takes.join(' ')} ${writes.join(' ')} };`
  );
  // Only typed columns change identity. Reuse the compiled factory when a table doubles.
  if (typed) {
    set.rebindFill = () =>
      factory(
        set.columns.map((pages) => pages[archetype]),
        defaults,
        accessors
      );
  }
  return (set.fill = factory(columns, defaults, accessors));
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
    factory = new Function(
      'c',
      'd',
      `// ${key}\n${binds.join(' ')} return function (row) { ${writes.join(' ')} };`
    ) as (columns: unknown[], defaults: unknown[]) => (row: number) => void;
    fillDefaultFactories.set(key, factory);
  }
  return factory;
}

/** Binds the default-only fill for a direct archetype when spawn gives no overrides. */
export function compileRowFillDefaults(
  set: ColumnSet,
  traits: TraitInstance[],
  archetype: number
): (row: number) => void {
  const columns: unknown[] = [];
  const defaults: unknown[] = [];
  for (const member of traits) {
    const store = member.store as Record<string, Column[]>;
    const schema = member.schema as Record<string, unknown>;
    for (const key in store) {
      columns.push(store[key][archetype]);
      const value = fieldDefault(schema[key]);
      defaults.push(Array.isArray(value) && value.length === 1 ? value[0] : value);
    }
  }
  return (set.fillDefaults = ensureFillDefaultFactory(set.strides, set.layout)(columns, defaults));
}

/** One copier and swapper per column layout. */
const rowCopiers = new Map<string, ColumnSet['copy']>();
const rowSwappers = new Map<string, ColumnSet['swap']>();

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
    copier = new Function(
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

/** Same-archetype row copy for swap-remove, loading each column array once. */
function ensureRowSwapper(strides: number[], key: string): ColumnSet['swap'] {
  let swapper = rowSwappers.get(key);
  if (swapper === undefined) {
    const body = strides.map((stride, k) => {
      const col = `c = columns[${k}][a];`;
      if (stride === 1) return `${col} c[t] = c[f];`;
      const elements = Array.from(
        { length: stride },
        (_, i) => `c[t * ${stride} + ${i}] = c[f * ${stride} + ${i}];`
      );
      return `${col} ${elements.join(' ')}`;
    });
    swapper = new Function(
      'columns',
      'a',
      'f',
      't',
      `// ${key}\nvar c; ${body.join(' ')}`
    ) as ColumnSet['swap'];
    rowSwappers.set(key, swapper);
  }
  return swapper;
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
    for (const key in store) {
      const column = createColumn(trait[$internal].schema[key], 1);
      store[key].push(column);
      if (!Array.isArray(column)) store[$pages] ??= [undefined];
    }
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
 * Extends a table trait's columns and reports whether the row fills need new bindings.
 */
export function growArchetypeColumns(instance: TraitInstance, archetype: number, capacity: number) {
  const store = instance.store;
  if (Array.isArray(store)) return;
  return growColumns(instance.schema as Record<string, unknown>, store, archetype, capacity);
}
