// @ts-nocheck
import { NumericField, fieldDefault } from '../storage/numeric';
import { resolveSchema } from '../storage/schema';
import { fromStandardSchema, isStandardJSONSchema } from '../storage/from-standard-schema';
import { createTableFactory } from '../storage/owned-table';
import { $internal } from '../internal';
import { ID, put, space } from './space';

/**
 * A trait definition is a list of columns and the functions compiled from it. A page holds the
 * trait's columns for one archetype, and pages[archetype] is undefined where no entity holds the
 * trait, so presence and data are one lookup. Every page has the same fields around its columns,
 * so code that meets the pages of many traits finds each field in the same place.
 *
 * A kind of trait differs in two functions. `link` runs once a value is in its row and `unlink`
 * before it leaves, which is where a relation or a key keeps its index.
 */
let nextId = 0;
export const WHOLE = '$:value';
export const TARGET = 'target';
export const ADDED = 'added';
export const CHANGED = 'changed';
/** Which rows hold the trait, a bit each. Null where every row of the archetype does. */
export const BITS = 'bits';
/**
 * What a trait, a pair or a relation keeps its reader under. A read by entity is then one call
 * with nothing to decide, so V8 can take the record apart where the call is made.
 */
export const $read = Symbol();
export const NEWEST = 'newest';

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
      /** The column of each archetype, which a lookup reaches in one step. */
      at: [],
      // A column of numbers holds nothing to let go of.
      holds: typeof value !== 'number' && typeof value !== 'boolean' && !isNumbers(value),
    };
  });
  const trait = (value) => [trait, value];
  const id = nextId++;
  const type = whole ? 'aos' : keys.length === 0 ? 'tag' : 'soa';
  // Every definition has every field from the start, so code that meets many kinds of trait
  // finds each field in the same place.
  const bits = [];
  const def = {
    id,
    trait,
    kind: 'trait',
    type,
    schema,
    columns,
    pages: [],
    /**
     * Which rows of each archetype hold the trait: their bits, null when every row does and
     * nothing when none can. A read by entity asks here and never meets a page.
     */
    bits,
    page: pageOf(id, columns),
    ...compileRows({ columns, type, hidden: extra?.hidden }, bits),
    /** Worlds that hear of writes, counted so a write nobody hears ends at once. */
    watched: 0,
    tracked: false,
    /** User code runs while the value is made, which has to be over before a row moves. */
    makes: columns.some((column) => typeof column.field === 'function'),
    /** Listeners of every kind in every world, so a change nobody follows ends at once. */
    heard: 0,
    /** The trait comes and goes, so gaining it sets a bit in the row's table and moves no row. */
    loose: false,
    /** How often it left a table, and the count at which to ask how it is best kept. Never at 0. */
    removes: 0,
    reviewAt: 64,
    /** The trait as a list, and the last plans, for a change of it alone. */
    alone: undefined,
    gain: { from: undefined, plan: undefined },
    lose: { from: undefined, plan: undefined },
    copy: undefined,
    copiedAt: undefined,
    /** The tag an entity holds after losing the trait, and the machine the trait is a state of. */
    loss: undefined,
    machine: undefined,
    /** What a pair adds. */
    link: undefined,
    unlink: undefined,
    hidden: undefined,
    relation: undefined,
    exclusive: undefined,
    many: false,
    sources: undefined,
    lists: undefined,
    scope: undefined,
    scoped: undefined,
    autoDestroy: undefined,
    check: undefined,
    isTaken: undefined,
    attach: undefined,
    detach: undefined,
    replace: undefined,
    moveScope: undefined,
    checkScope: undefined,
  };
  Object.assign(def, extra);
  def.alone = [def];
  trait.schema = schema;
  Object.defineProperty(trait, $internal, { value: def });
  Object.defineProperty(trait, $read, { value: def.get });
  Object.defineProperty(trait, 'id', { value: def.id, enumerable: true });
  /** Says where a trait is kept from the start: in every row, or as a bit in those that hold it. */
  trait.setStorage = (kind) => {
    def.loose = kind === 'sparse';
    def.reviewAt = 0;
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

/** A column of a page. The trait's own are in a record, and the rest are fields of the page. */
const column = (p, { key, head }) => (head ? `${p}.${key}` : `${p}.columns[${name(key)}]`);

const store = ({ key, stride }, p, r, value) =>
  stride === 0
    ? `${p}.columns[${name(key)}][${r}] = ${value};`
    : `{ const a = ${p}.columns[${name(key)}], v = ${value}, b = ${r} * ${stride};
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
  ...(def.hidden ?? []).map((key) => ({ key, stride: 0, head: true, holds: key === TARGET })),
  ...(def.tracked ? [ADDED, CHANGED].map((key) => ({ key, stride: 0, head: true })) : []),
];

export const emitCopy = (def, a, f, b, t) =>
  columnsOf(def)
    .map((of) =>
      of.stride === 0
        ? `${column(b, of)}[${t}] = ${column(a, of)}[${f}];`
        : `{ const s = ${column(a, of)}, d = ${column(b, of)}; ${unroll(of.stride, (i) => `d[${t} * ${of.stride} + ${i}] = s[${f} * ${of.stride} + ${i}];`)} }`
    )
    .join(' ') +
  (def.tracked && a !== b ? `${b}.newest = Math.max(${b}.newest, ${a}.changed[${f}]);` : '');

/** Lets go of what a row holds, so nothing is kept alive by a row that is over. */
export const emitClear = (def, p, r) =>
  columnsOf(def)
    .filter((of) => of.holds)
    .map((of) =>
      unroll(of.stride || 1, (i) => `${column(p, of)}[${r} * ${of.stride || 1} + ${i}] = undefined;`)
    )
    .join(' ');

/** The same as functions of a trait, for code that meets one trait at a time. */
function compileRows(def, bits) {
  const { columns, type } = def;
  const whole = type === 'aos';
  // A column is found through its page, or by archetype in the list the column keeps.
  const paged = ({ key }) => `c[${name(key)}]`;
  const listed = (column) => `a${columns.indexOf(column)}[id]`;
  const element = (column, at) =>
    column.stride === 0
      ? `${at(column)}[r]`
      : column.stride > 16
        ? `${at(column)}.slice(r * ${column.stride}, (r + 1) * ${column.stride})`
        : `[${Array.from({ length: column.stride }, (_, i) => `${at(column)}[r * ${column.stride} + ${i}]`)}]`;
  const bound = [];
  const defaults = emitDefaults(def, 'd', (value) => `b[${bound.push(value) - 1}]`);
  const record = (at) =>
    `return ${whole ? element(columns[0], at) : `{ ${columns.map((column) => `${name(column.key)}: ${element(column, at)}`)} }`};`;
  const fill = (at) =>
    whole
      ? `return ${element(columns[0], at)};`
      : `${columns
          .map((column) =>
            column.stride === 0
              ? `out[${name(column.key)}] = ${at(column)}[r];`
              : `{ const o = out[${name(column.key)}], a = ${at(column)}; ${unroll(column.stride, (i) => `o[${i}] = a[r * ${column.stride} + ${i}];`)} }`
          )
          .join(' ')} return out;`;
  // Only what a row refers to is let go. Numbers stay, since the next write replaces them.
  const cleared = emitClear(def, 'p', 'r');
  // A miss is a call, so that until a read first misses, V8 takes every read to give a record.
  return compile(
    'b, bits, ats, space',
    `${defaults}
      ${columns.map((_, k) => `const a${k} = ats[${k}];`).join(' ')}
      const missed = () => undefined;
      return {
        make: function (value) { return ${whole ? given(def, 0, 'value', 'd') : `{ ${columns.map(({ key }, k) => `${name(key)}: ${given(def, k, 'value', 'd')}`)} }`}; },
        write: function (p, r, value) { ${emitWrite(def, 'p', 'r', 'value', 'd')} },
        read: ${type === 'tag' ? 'undefined' : `function (p, r) { const c = p.columns; ${record(paged)} }`},
        clear: ${cleared ? `function (p, r) { ${cleared} }` : 'undefined'},
        fill: function (p, r, out) { const c = p.columns; ${fill(paged)} },
        get: function (entity, out) {
          const at = space.at, s = (entity & ${ID}) << 1, id = at[s], r = at[s + 1], held = bits[id];
          if (held !== null && (held === undefined || (held[r >>> 5] & (1 << r)) === 0)) return missed();
          ${type === 'tag' ? 'return undefined;' : `if (out === undefined) { ${record(listed)} } ${fill(listed)}`}
        },
        set: function (p, r, value) { ${whole ? store(columns[0], 'p', 'r', 'value') : columns.map((column) => `if (${name(column.key)} in value) ${store(column, 'p', 'r', `value[${name(column.key)}]`)}`).join(' ')} },
      };`
  )(
    bound,
    bits,
    columns.map((column) => column.at),
    space
  );
}

/**
 * V8 gives a new array the kind that arrays from the same place in the source came to have. Each
 * trait makes its pages from source of its own, so a column is of the kind its values need. The
 * record of columns comes from a constructor the traits of one schema share. A plain object
 * would share its shape with every object of the app that has the same keys.
 */
const pageOf = (id, columns) =>
  new Function(
    'Columns',
    `// ${id}
    return (bits) => ({ bits, held: 0, newest: 0, rows: 0, added: null, changed: null, target: null, slot: null, scope: null, values: null,
      columns: new Columns(${columns.map(() => '[]')}) });`
  )(
    compile(
      '',
      `return function Columns(${columns.map((_, k) => `c${k}`)}) { ${columns.map(({ key }, k) => `this[${name(key)}] = c${k};`).join(' ')} };`
    )()
  );

export function addPage(def, archetype, loose) {
  const page = def.page(loose ? new Int32Array(0) : null);
  if (def.hidden) for (const key of def.hidden) page[key] = [];
  if (def.tracked) ((page[ADDED] = []), (page[CHANGED] = []));
  put(def.pages, archetype.id, page);
  growPage(def, page, archetype.capacity, archetype.id);
  return page;
}

/** Only typed columns and bits are of a fixed length. Other columns grow as rows are written. */
export function growPage(def, page, capacity, id) {
  const bits = page[BITS];
  if (bits !== null) (page[BITS] = new Int32Array((capacity + 31) >>> 5)).set(bits);
  if (id !== undefined) put(def.bits, id, page[BITS]);
  for (const { key, field, stride, typed, at } of def.columns) {
    if (typed) {
      const Buffer = field.shared ? SharedArrayBuffer : ArrayBuffer;
      const bytes = capacity * (stride || 1) * field.array.BYTES_PER_ELEMENT;
      const grown = new field.array(new Buffer(bytes));
      grown.set(page.columns[key]);
      page.columns[key] = grown;
    }
    if (id !== undefined) put(at, id, page.columns[key]);
  }
}

/** Forgets the page an archetype had for a trait. */
export function dropPage(def, id) {
  def.pages[id] = undefined;
  def.bits[id] = undefined;
  for (const { at } of def.columns) at[id] = undefined;
}

/** Fills the columns of a loose trait up to a row, since a gap would slow the whole column. */
export function pad(def, page, row) {
  page.rows = row + 1;
  for (const { key, field, stride, typed } of def.columns) {
    if (typed) continue;
    const value = typeof field === 'function' ? undefined : field;
    const list = page.columns[key];
    for (let i = list.length; i < row * (stride || 1); i++)
      list.push(stride ? value[i % stride] : value);
  }
  if (def.hidden)
    for (const key of def.hidden) while (page[key].length < row) page[key].push(undefined);
  if (def.tracked) while (page[ADDED].length < row) (page[ADDED].push(0), page[CHANGED].push(0));
}

/** A row gains a loose trait. Its values are written after. */
export function raise(def, page, row) {
  if (row >= page.rows) pad(def, page, row);
  page[BITS][row >>> 5] |= 1 << row;
  page.held++;
}

/** A row loses a loose trait. */
export function lower(def, page, row) {
  page[BITS][row >>> 5] &= ~(1 << row);
  page.held--;
  if (def.clear !== undefined) def.clear(page, row);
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
