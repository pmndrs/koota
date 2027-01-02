// @ts-nocheck
import { NumericField, fieldDefault } from '../storage/numeric';
import { resolveSchema } from '../storage/schema';
import { fromStandardSchema, isStandardJSONSchema } from '../storage/from-standard-schema';
import { createTableFactory } from '../storage/owned-table';
import { $internal } from '../internal';
import { put, space } from './space';

/**
 * A trait definition is a list of columns and the functions compiled from it. A page holds the
 * trait's columns for one archetype, and pages[archetype] is undefined where no entity holds the
 * trait, so presence and data are one lookup.
 *
 * A kind of trait differs in two functions. `link` runs once a value is in its row and `unlink`
 * before it leaves, which is where a relation or a key keeps its index.
 */
let nextId = 0;
export const WHOLE = '$:value';
export const TARGET = '$:target';
export const ADDED = '$:added';
export const CHANGED = '$:changed';
/** Which rows hold the trait, a bit each. Null where every row of the archetype does. */
export const BITS = '$:bits';
export const NEWEST = '$:newest';

export function define(schema, extra) {
  if (isStandardJSONSchema(schema)) schema = fromStandardSchema(schema);
  if (Array.isArray(schema)) schema = createTableFactory(schema);
  schema = resolveSchema(schema, false);
  const whole = typeof schema === 'function';
  const keys = whole ? [WHOLE] : Object.keys(schema);
  const columns = keys.map((key) => {
    const field = whole ? schema : schema[key];
    const value = fieldDefault(field);
    return {
      key,
      field,
      stride: Array.isArray(value) ? value.length : 0,
      typed: field instanceof NumericField,
      // A column of numbers holds nothing to let go of.
      holds: typeof value !== 'number' && typeof value !== 'boolean' && !isNumbers(value),
    };
  });
  const trait = (value) => [trait, value];
  const def = {
    id: nextId++,
    trait,
    kind: 'trait',
    type: whole ? 'aos' : keys.length === 0 ? 'tag' : 'soa',
    schema,
    columns,
    pages: [],
    /** Worlds that hear of writes, counted so a write nobody hears ends at once. */
    watched: 0,
    tracked: false,
    /** User code runs while the value is made, which has to be over before a row moves. */
    makes: columns.some((column) => typeof column.field === 'function'),
    link: undefined,
    unlink: undefined,
    /** Listeners of every kind in every world, so a change nobody follows ends at once. */
    heard: 0,
    /** The trait comes and goes, so gaining it sets a bit in the row's table and moves no row. */
    loose: false,
    removes: 0,
    reviewAt: 64,
    ...extra,
  };
  /** The trait as a list, for a change of it alone. */
  def.alone = [def];
  def.gain = { from: undefined, plan: undefined };
  def.lose = { from: undefined, plan: undefined };
  trait.schema = schema;
  Object.defineProperty(trait, $internal, { value: def });
  Object.defineProperty(trait, 'id', { value: def.id, enumerable: true });
  compileRows(def);
  /** Says where a trait is kept from the start: in every row, or as a bit in those that hold it. */
  trait.setStorage = (kind) => {
    def.loose = kind === 'sparse';
    def.reviewAt = Infinity;
    return trait;
  };
  return trait;
}

const isNumbers = (value) => Array.isArray(value) && value.every((n) => typeof n === 'number');

const sources = new Map();
/** One function serves every trait whose source comes out the same. */
export function compile(names, source) {
  const key = names + source;
  let made = sources.get(key);
  if (made === undefined) sources.set(key, (made = new Function(names, `'use strict'; ${source}`)));
  return made;
}

/** Writes one statement for each element of a tuple, or a loop when it is long. */
export const unroll = (stride, emit) =>
  stride > 16
    ? `for (let i = 0; i < ${stride}; i++) { ${emit('i')} }`
    : Array.from({ length: stride }, (_, i) => emit(i)).join(' ');

const name = JSON.stringify;

/* Source for what is done to a row. The names stand for a page, a row and a value. */

const store = ({ key, stride }, p, r, value) =>
  stride === 0
    ? `${p}[${name(key)}][${r}] = ${value};`
    : `{ const a = ${p}[${name(key)}], v = ${value}, b = ${r} * ${stride};
      if (v.length !== ${stride}) throw new RangeError('Koota: [TUPLE_LENGTH] ' + ${name(key)} + ' takes a tuple of ${stride}. Received one of ' + v.length + '.');
      ${unroll(stride, (i) => `a[b + ${i}] = v[${i}];`)} }`;

/** A field of a value, or its default, which is the constant d with the number of the column. */
const given = (def, k, value, d) => {
  const initial = typeof def.columns[k].field === 'function' ? `${d}${k}()` : `${d}${k}`;
  const key = name(def.columns[k].key);
  return def.type === 'aos'
    ? `${value} ?? ${initial}`
    : `${value} != null && ${key} in ${value} ? ${value}[${key}] : ${initial}`;
};

export const emitDefaults = (def, d, bound) =>
  def.columns.map(({ field }, k) => `const ${d}${k} = ${bound(fieldDefault(field))};`).join(' ');

export const emitWrite = (def, p, r, value, d) =>
  def.columns
    .map((column, k) =>
      store(column, p, r, value === undefined ? `${d}${k}` : given(def, k, value, d))
    )
    .join(' ');

const columnsOf = (def) => [
  ...def.columns,
  ...(def.hidden ?? []).map((key) => ({ key, stride: 0, holds: key === TARGET })),
  ...(def.tracked ? [ADDED, CHANGED].map((key) => ({ key, stride: 0 })) : []),
];

export const emitCopy = (def, a, f, b, t) =>
  columnsOf(def)
    .map(({ key, stride }) =>
      stride === 0
        ? `${b}[${name(key)}][${t}] = ${a}[${name(key)}][${f}];`
        : `{ const s = ${a}[${name(key)}], d = ${b}[${name(key)}]; ${unroll(stride, (i) => `d[${t} * ${stride} + ${i}] = s[${f} * ${stride} + ${i}];`)} }`
    )
    .join(' ') +
  (def.tracked && a !== b
    ? `${b}[${name(NEWEST)}] = Math.max(${b}[${name(NEWEST)}], ${a}[${name(CHANGED)}][${f}]);`
    : '');

/** Lets go of what a row holds, so nothing is kept alive by a row that is over. */
export const emitClear = (def, p, r) =>
  columnsOf(def)
    .filter((column) => column.holds)
    .map(({ key, stride }) =>
      unroll(stride || 1, (i) => `${p}[${name(key)}][${r} * ${stride || 1} + ${i}] = undefined;`)
    )
    .join(' ');

/** The same as functions of a trait, for code that meets one trait at a time. */
function compileRows(def) {
  const { columns, type } = def;
  const whole = type === 'aos';
  const element = ({ key, stride }) =>
    stride === 0
      ? `p[${name(key)}][r]`
      : stride > 16
        ? `p[${name(key)}].slice(r * ${stride}, (r + 1) * ${stride})`
        : `[${Array.from({ length: stride }, (_, i) => `p[${name(key)}][r * ${stride} + ${i}]`)}]`;
  const bound = [];
  const defaults = emitDefaults(def, 'd', (value) => `b[${bound.push(value) - 1}]`);
  Object.assign(
    def,
    compile(
      'b',
      `${defaults}
      return {
        make: function (value) { return ${whole ? given(def, 0, 'value', 'd') : `{ ${columns.map(({ key }, k) => `${name(key)}: ${given(def, k, 'value', 'd')}`)} }`}; },
        write: function (p, r, value) { ${emitWrite(def, 'p', 'r', 'value', 'd')} },
        read: function (p, r) { return ${whole ? element(columns[0]) : `{ ${columns.map((column) => `${name(column.key)}: ${element(column)}`)} }`}; },
        clear: function (p, r) { ${emitClear(def, 'p', 'r')} },
        fill: function (p, r, out) { ${
          whole
            ? `return ${element(columns[0])};`
            : `${columns
                .map(({ key, stride }) =>
                  stride === 0
                    ? `out[${name(key)}] = p[${name(key)}][r];`
                    : `{ const o = out[${name(key)}], a = p[${name(key)}]; ${unroll(stride, (i) => `o[${i}] = a[r * ${stride} + ${i}];`)} }`
                )
                .join(' ')} return out;`
        } },
        set: function (p, r, value) { ${whole ? store(columns[0], 'p', 'r', 'value') : columns.map((column) => `if (${name(column.key)} in value) ${store(column, 'p', 'r', `value[${name(column.key)}]`)}`).join(' ')} },
      };`
    )(bound)
  );
  if (type === 'tag') def.read = undefined;
}

/**
 * V8 gives each array the kind that arrays from the same place in the source came to have, so
 * numbers have a place of their own, where they are never boxed.
 */
function createColumn({ field, typed, holds }) {
  if (typed) return new field.array(0);
  const column = holds ? [undefined] : [0.5];
  column.pop();
  return column;
}

export function addPage(def, archetype, loose) {
  const { id, capacity } = archetype;
  const page = {
    [BITS]: loose ? new Int32Array((capacity + 31) >>> 5) : null,
    [NEWEST]: 0,
    held: 0,
    rows: 0,
  };
  for (const column of def.columns) page[column.key] = createColumn(column);
  if (def.hidden) for (const key of def.hidden) page[key] = [];
  if (def.tracked) ((page[ADDED] = []), (page[CHANGED] = []));
  put(def.pages, id, page);
  growPage(def, page, capacity);
  return page;
}

/** Only typed columns and bits are of a fixed length. Other columns grow as rows are written. */
export function growPage(def, page, capacity) {
  const bits = page[BITS];
  if (bits !== null) (page[BITS] = new Int32Array((capacity + 31) >>> 5)).set(bits);
  for (const { key, field, stride, typed } of def.columns) {
    if (!typed) continue;
    const Buffer = field.shared ? SharedArrayBuffer : ArrayBuffer;
    const bytes = capacity * (stride || 1) * field.array.BYTES_PER_ELEMENT;
    const grown = new field.array(new Buffer(bytes));
    grown.set(page[key]);
    page[key] = grown;
  }
}

/** Fills the columns of a loose trait up to a row, since a gap would slow the whole column. */
export function pad(def, page, row) {
  if (row < page.rows) return;
  page.rows = row + 1;
  for (const { key, field, stride, typed } of def.columns) {
    if (typed) continue;
    const value = typeof field === 'function' ? undefined : field;
    const list = page[key];
    for (let i = list.length; i < row * (stride || 1); i++)
      list.push(stride ? value[i % stride] : value);
  }
  if (def.hidden)
    for (const key of def.hidden) while (page[key].length < row) page[key].push(undefined);
  if (def.tracked) while (page[ADDED].length < row) (page[ADDED].push(0), page[CHANGED].push(0));
}

/** A row gains a loose trait. Its values are written after. */
export function raise(def, page, row) {
  if (def.type !== 'tag' || def.tracked || def.hidden !== undefined) pad(def, page, row);
  page[BITS][row >>> 5] |= 1 << row;
  page.held++;
}

/** A row loses a loose trait. */
export function lower(def, page, row) {
  page[BITS][row >>> 5] &= ~(1 << row);
  page.held--;
  if (def.type !== 'tag' || def.hidden !== undefined) def.clear(page, row);
}

/** Gives a trait the stamps Added and Changed read, from the first query that asks for them. */
export function track(def) {
  if (def.tracked) return;
  def.tracked = true;
  space.layout++;
  def.pages.forEach((page, id) => {
    if (!page) return;
    page[ADDED] = [];
    page[CHANGED] = [];
    page.rows = 0;
    pad(def, page, space.archetypes[id].entities.length);
  });
  def.watched++;
  def.heard++;
}

/** Notes that a row gained the trait or was written. */
export function stamp(page, row, gained) {
  if (gained) page[ADDED][row] = space.clock;
  page[CHANGED][row] = page[NEWEST] = space.clock;
}

export function trait(schema = {}) {
  return define(schema);
}

/** A fresh value of a trait as plain data, for get to fill. */
export function record(trait) {
  const def = trait[$internal].def ?? trait[$internal];
  if (def.type === 'tag') return undefined;
  const made = def.make(undefined);
  for (const key in def.schema) if (Array.isArray(made[key])) made[key] = made[key].slice();
  return made;
}
