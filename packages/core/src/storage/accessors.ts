import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { growPageTable, setPage } from '../entity/page-table';
import type { TraitAccessors } from '../trait/types';
import { createColumn } from './columns';
import { createCursorCompiler } from './cursors';
import { addFlatPage, isFlatSchema } from './flat';
import { NumericField } from './numeric';
import { getStride, isRequired } from './schema';
import { createReleaseFunction, growSparsePage } from './stores';
import type {
  AddAccessor,
  GetAccessor,
  GetIntoAccessor,
  Schema,
  SetAccessor,
  StoreType,
} from './types';

/**
 * Source that rejects a tuple value of another length, with assertions on. A shorter one would
 * leave elements unset and a longer one would be cut short.
 */
export function tupleLengthCheck(value: string, stride: number, key: string) {
  if (!assertsEnabled) return '';
  const message = JSON.stringify(
    `Koota: [TUPLE_LENGTH] ${key} takes a tuple of ${stride}. Received one of `
  );
  return `if (${value}.length !== ${stride}) throw new RangeError(${message} + ${value}.length + '.');`;
}

/** Unrolls a statement for each tuple element, since the stride is fixed per trait. */
function unroll(stride: number, statement: (c: number) => string): string {
  return Array.from({ length: stride }, (_, c) => statement(c)).join(' ');
}

// Keys only appear as property names, so shared scratch locals cannot collide.
// Set runs only for members, so add has already created their pages.
/** Source that finds page p and offset o, then writes the keys a value has there. */
function compileSoASet(
  schema: Schema,
  locate: string,
  column: (key: string, k: number) => string = (key) => `store.${key}`
): string {
  const keys = Object.keys(schema);
  let hasTuple = false;
  const writes = keys
    .map((key, k) => {
      const col = column(key, k);
      const stride = getStride(schema, key);
      if (stride === 0) {
        return `if ('${key}' in value) ${col}[p][o] = value.${key};`;
      }
      hasTuple = true;
      return `if ('${key}' in value) { tc = ${col}[p]; tv = value.${key}; tb = o * ${stride}; ${tupleLengthCheck('tv', stride, key)} ${unroll(
        stride,
        (i) => `tc[tb + ${i}] = tv[${i}];`
      )} }`;
    })
    .join('\n    ');

  return `${locate}
        ${hasTuple ? 'var tc, tv, tb;\n        ' : ''}${writes}`;
}

function createSoASetFunction(schema: Schema, locate: string): SetAccessor {
  return compileFunction(
    'ctx',
    'index',
    'store',
    'value',
    compileSoASet(schema, locate)
  ) as SetAccessor;
}

/**
 * A writer of a schema record by one index, compiled around the rows and the store it writes, as
 * the reader below is. Column arrays are hoisted once so every write skips store property loads.
 */
export function createRowSetter(
  schema: Schema,
  locate: string,
  rows: unknown,
  store: unknown
): (index: number, value: unknown) => void {
  const keys = Object.keys(schema);
  const binds = keys.map((key, k) => `var s${k} = store.${key};`).join(' ');
  return compileFunction(
    'rows',
    'store',
    `${binds} return function (index, value) { ${compileSoASet(schema, locate, (_, k) => `s${k}`)} };`
  )(rows, store);
}

/** Bind converted numeric defaults once. Factories still run for each new record. */
function bindDefaults(schema: Schema, tag = '') {
  return Object.keys(schema)
    .map((key, k) =>
      (schema as Record<string, unknown>)[key] instanceof NumericField
        ? `var d${tag}${k} = schema${tag}[${JSON.stringify(key)}].value;`
        : ''
    )
    .join('');
}

/** The expression that supplies a missing field when a record is created. */
function defaultSource(schema: Schema, key: string, k: number, tag = '') {
  const field = (schema as Record<string, unknown>)[key];
  const read = `schema${tag}[${JSON.stringify(key)}]`;
  if (field instanceof NumericField) return `d${tag}${k}`;
  return typeof field === 'function' ? `${read}()` : read;
}

/** Source that writes every key at page p and offset o, from value or its schema default. */
function compileSoAWrites(schema: Schema): string {
  return Object.keys(schema)
    .map((key, k) => {
      const fallback = defaultSource(schema, key, k);
      const source = `value != null && '${key}' in value ? value.${key}`;
      const stride = getStride(schema, key);
      if (stride === 0) {
        return `store.${key}[p][o] = ${source} : ${fallback};`;
      }
      return `var c${k} = store.${key}[p], v${k} = ${source} : ${fallback}, b${k} = o * ${stride}; ${tupleLengthCheck(`v${k}`, stride, key)} ${unroll(
        stride,
        (c) => `c${k}[b${k} + ${c}] = v${k}[${c}];`
      )}`;
    })
    .join('\n    ');
}

/**
 * Writes a record at a page and offset whose columns already exist, which is how a table row is
 * filled. Undefined for a schema that stores nothing.
 */
export function createRowWriter(
  schema: Schema
): ((store: any, p: number, o: number, value: unknown) => void) | undefined {
  if (typeof schema === 'function') {
    return (store, p, o, value) => {
      store[p][o] = value;
    };
  }
  if (Object.keys(schema).length === 0) return undefined;
  return compileFunction(
    'schema',
    `${bindDefaults(schema)} return function (store, p, o, value) { ${compileSoAWrites(schema)} };`
  )(schema);
}

/** Creates the entity's pages if needed, then writes every key from value or its schema default. */
function createSoAAddFunction(schema: Schema): AddAccessor {
  const keys = Object.keys(schema);
  // A sparse cursor may keep its page across walks. Allocate typed pages at full size.
  const capacity = Object.values(schema).some((field) => field instanceof NumericField)
    ? '1024'
    : 'p === ctx.entityIndex.ownedPages[0] ? 1 << (32 - Math.clz32(o | 63)) : 1024';
  // Pages for every key are created together, so the first key stands in for all of them.
  // Only the world's first leased page starts short. Later pages need no growth.
  const pages = keys
    .map((key, slot) => `setPage(store.${key}, p, createColumn(schema.${key}, capacity, ${slot}));`)
    .join(' ');
  const writes = compileSoAWrites(schema);
  // A world's flat columns hand out the page when they hold the trait.
  const flat = isFlatSchema(schema) ? 'if (addFlatPage(ctx, schema, store, p)) return;' : '';

  // Outlining first writes keeps page allocation out of the generated initializer's inlining budget.
  return compileFunction(
    'schema',
    'createColumn',
    'growSparsePage',
    'setPage',
    'addFlatPage',
    `
      ${bindDefaults(schema)}
      function ensurePage(ctx, store, p, o, page) {
        var capacity = ${capacity};
        if (!page) { ${flat} ${pages} }
        else growSparsePage(schema, store, p, capacity);
      }
      return function (ctx, index, store, value) {
        var p = index >>> 10, o = index & 1023;
        var page = store.${keys[0]}[p];
        if (!page || page.length <= o * ${getStride(schema, keys[0]) || 1}) {
          ensurePage(ctx, store, p, o, page);
        }
        ${writes}
      };
      `
  )(schema, createColumn, growSparsePage, setPage, addFlatPage) as AddAccessor;
}

/**
 * A reader of a schema record by one index, compiled around the rows and the store it reads. The
 * locate source finds the page and offset from the index and the rows. It returns a new record,
 * or fills the one it is given and returns that. Each trait gets a function of its own, so every
 * one sees only its own columns.
 */
export function createRowReader(
  schema: Schema,
  locate: string,
  rows: unknown,
  store: unknown
): (index: number, out?: Record<string, unknown>) => unknown {
  const keys = Object.keys(schema);
  const binds = keys.map((key, k) => `var s${k} = store.${key};`).join(' ');
  const col = (_: string, k: number) => `s${k}`;
  return compileFunction(
    'rows',
    'store',
    'miss',
    `${binds}
      function fill(p, o, out) { ${compileSoAFill(schema, col)} }
      return function (index, out) {
        ${locate}
        if (out !== undefined) return fill(p, o, out);
        ${compileSoASnapshot(schema, col)}
      };`
  )(rows, store, noop);
}

/** Read every field and tuple element before the row moves. */
export function createInitializer(schema: Schema): (value: unknown) => any {
  if (typeof schema === 'function') return (value) => value ?? schema();
  const keys = Object.keys(schema);
  if (keys.length === 0) return () => undefined;

  const fields = keys.map((key, k) => `${JSON.stringify(key)}: ${readValue(schema, key, k)}`);
  return compileFunction(
    'schema',
    `${bindDefaults(schema)} return function (value) { ${createInitializerReads(schema, keys)} return { ${fields.join(', ')} }; };`
  )(schema);
}

/**
 * Read defaults, overrides and tuple elements into locals before writing any field. The elements
 * of a tuple each get their own, so a row is written without a copy of the tuple. Code that
 * reads several traits gives each a tag, which ends the names of its value, schema and locals.
 * Code that knows which fields it is given names the source of each, and every other field takes its
 * default.
 */
export function createInitializerReads(
  schema: Schema,
  keys: string[],
  tag = '',
  given?: Map<string, string>
) {
  return keys
    .map((key, k) => {
      const name = JSON.stringify(key);
      const local = `v${tag}${k}`;
      const value = `value${tag}`;
      const fallback = defaultSource(schema, key, k, tag);
      let read =
        given === undefined
          ? `var ${local} = ${value} != null && ${name} in ${value} ? ${value}[${name}] : ${fallback};`
          : `var ${local} = ${given.get(key) ?? fallback};`;
      const elements = elementLocals(schema, key, k, tag);
      // Typed array writes coerce their input. Do that while a failure still leaves the row intact.
      const numeric = (schema as Record<string, unknown>)[key] instanceof NumericField ? '+' : '';
      if (elements) {
        const values = elements.map((element, c) => `${element} = ${numeric}${local}[${c}]`);
        read += ` ${tupleLengthCheck(local, elements.length, key)} var ${values.join(', ')};`;
      } else if (numeric) read += ` ${local} = +${local};`;
      return read;
    })
    .join('\n');
}

/** Source that makes a value out of the locals its field was read into. */
export function readValue(schema: Schema, key: string, k: number, tag = ''): string {
  const elements = elementLocals(schema, key, k, tag);
  return elements ? `[${elements.join(', ')}]` : `v${tag}${k}`;
}

function elementLocals(schema: Schema, key: string, k: number, tag: string) {
  const stride = getStride(schema, key);
  if (stride !== 0) return Array.from({ length: stride }, (_, c) => `v${tag}${k}_${c}`);
}

/**
 * Source that reads what a record starts with into locals and writes them to a row of the columns
 * it names, which it takes from the store by archetype id.
 */
export function compileFieldRow(schema: Schema, tag: string, given?: Map<string, string>) {
  const column = `c${tag}`;
  if (typeof schema === 'function') {
    return {
      binds: '',
      reads: `var v${tag} = value${tag} ?? schema${tag}();`,
      columns: [{ name: column, source: `store${tag}[id]` }],
      writes: `${column}[row] = v${tag};`,
    };
  }
  const keys = Object.keys(schema);
  return {
    binds: bindDefaults(schema, tag),
    reads: createInitializerReads(schema, keys, tag, given),
    columns: keys.map((key, k) => ({
      name: column + k,
      source: `store${tag}[${JSON.stringify(key)}][id]`,
    })),
    writes: keys
      .map((key, k) => {
        const elements = elementLocals(schema, key, k, tag);
        if (!elements) return `${column}${k}[row] = v${tag}${k};`;
        const writes = elements.map((element, c) => `${column}${k}[base + ${c}] = ${element};`);
        return `base = row * ${elements.length}; ${writes.join(' ')}`;
      })
      .join(' '),
  };
}

/**
 * Source that returns a new record of the values at page p and offset o. Tuples are copied into
 * fresh arrays, so the result never aliases storage.
 */
function compileSoASnapshot(
  schema: Schema,
  column: (key: string, k: number) => string = (key) => `store.${key}`
): string {
  const keys = Object.keys(schema);
  const pages = keys
    .map((key, k) => {
      const stride = getStride(schema, key);
      return stride === 0 ? '' : `var c${k} = ${column(key, k)}[p], b${k} = o * ${stride};`;
    })
    .join(' ');
  const fields = keys.map((key, k) => {
    const stride = getStride(schema, key);
    if (stride === 0) return `${key}: ${column(key, k)}[p][o]`;
    return `${key}: [${Array.from({ length: stride }, (_, c) => `c${k}[b${k} + ${c}]`).join(', ')}]`;
  });
  return `${pages}
        return { ${fields.join(', ')} };`;
}

/**
 * Source that fills the caller's record out with the values at page p and offset o and returns
 * it. Tuples are copied into the arrays it already holds, so nothing is allocated.
 */
function compileSoAFill(
  schema: Schema,
  column: (key: string, k: number) => string = (key) => `store.${key}`
): string {
  const writes = Object.keys(schema)
    .map((key, k) => {
      const stride = getStride(schema, key);
      if (stride === 0) return `out.${key} = ${column(key, k)}[p][o];`;
      return `var c${k} = ${column(key, k)}[p], b${k} = o * ${stride}, d${k} = out.${key}; ${unroll(
        stride,
        (c) => `d${k}[${c}] = c${k}[b${k} + ${c}];`
      )}`;
    })
    .join(' ');
  return `${writes}
        return out;`;
}

function createSoAGetFunction(schema: Schema, locate: string): GetAccessor {
  return compileFunction(
    'ctx',
    'index',
    'store',
    `${locate}
        ${compileSoASnapshot(schema)}`
  ) as GetAccessor;
}

/** Kept apart from get so snapshot reads stay as small as possible. */
function createSoAGetIntoFunction(schema: Schema, locate: string): GetIntoAccessor {
  return compileFunction(
    'ctx',
    'index',
    'store',
    'out',
    `
        ${locate}
        ${compileSoAFill(schema)}
        `
  ) as GetIntoAccessor;
}

/**
 * Compiles a builder for a record of the schema defaults, the value add stores when given none.
 * Keys follow the get literal so records and snapshots share a hidden class, and every tuple gets
 * its own array. A required key has no default, so it starts undefined until get fills it.
 */
function createSoARecordFunction(schema: Schema): () => any {
  const fields = Object.keys(schema).map((key, k) => {
    const field = (schema as Record<string, unknown>)[key];
    const name = JSON.stringify(key);
    const stride = getStride(schema, key);
    if (isRequired(field)) return `${name}: undefined`;
    const fallback = defaultSource(schema, key, k);
    if (stride === 0) return `${name}: ${fallback}`;
    return `${name}: [${Array.from({ length: stride }, (_, c) => `${fallback}[${c}]`).join(', ')}]`;
  });

  return compileFunction(
    'schema',
    `${bindDefaults(schema)} return function () { return { ${fields.join(', ')} }; };`
  )(schema);
}

function createAoSAddFunction(schema: Schema): AddAccessor {
  return (_ctx, index, store, value) => {
    const p = index >>> 10;
    const o = index & 1023;
    const page = store[p] ?? setPage(store, p, []);
    // The page is filled up to the entity, so it stays a packed list as a column is.
    if (page.length < o) growPageTable(page, o, undefined);
    page[o] = value ?? (schema as () => unknown)();
  };
}

export const readAoS: GetAccessor = (_ctx, index, store) => store[index >>> 10][index & 1023];

export const writeAoS: SetAccessor = (_ctx, index, store, value) => {
  store[index >>> 10][index & 1023] = value;
};

export const noop = () => undefined;

const createAddFunction: Record<StoreType, (schema: Schema) => AddAccessor> = {
  soa: createSoAAddFunction,
  aos: createAoSAddFunction,
  tag: () => noop,
};

const createSetFunction: Record<StoreType, (schema: Schema, locate: string) => SetAccessor> = {
  soa: createSoASetFunction,
  aos: () => writeAoS,
  tag: () => noop,
};

const createGetFunction: Record<StoreType, (schema: Schema, locate: string) => GetAccessor> = {
  soa: createSoAGetFunction,
  aos: () => readAoS,
  tag: () => noop,
};

// AoS records are the stored values themselves, so they have nothing to copy into out.
const createGetIntoFunction: Record<StoreType, (schema: Schema, locate: string) => GetIntoAccessor> =
  {
    soa: createSoAGetIntoFunction,
    aos: () => readAoS,
    tag: () => noop,
  };

function noRecord(): never {
  throw new Error(
    'Koota: [NO_RECORD] A required trait or relation value has no default, so it has no record.'
  );
}

// An AoS factory already builds its default record, and a tag has none. A required value has no
// default to build, so asking for its record throws in every build.
export const createRecordFunction: Record<StoreType, (schema: Schema) => () => any> = {
  soa: createSoARecordFunction,
  aos: (schema) => (isRequired(schema) ? noRecord : (schema as () => unknown)),
  tag: () => noop,
};

/** True when the defaults alone can be written without calling user code. */
export function storesDirectly(schema: Schema, type: StoreType): boolean {
  if (type === 'tag') return true;
  return (
    type === 'soa' &&
    Object.values(schema).every((field) => typeof field !== 'function' && !isRequired(field))
  );
}

/**
 * The readers and the writer of a schema record that a locate source finds, for a storage that
 * has its own way to the record and needs nothing else of an accessor set.
 */
export function createLocatedAccessors(schema: Schema, locate: string) {
  return {
    get: createSoAGetFunction(schema, locate),
    getInto: createSoAGetIntoFunction(schema, locate),
    set: createSoASetFunction(schema, locate),
  };
}

/**
 * The accessors compiled from a schema for its storage type. The locate source turns the index
 * an accessor is given into the page p and the offset o of the record. By default the index is an
 * entity id, whose page and offset are its own.
 */
export function createSchemaAccessors(
  schema: Schema,
  type: StoreType,
  locate = 'var p = index >>> 10, o = index & 1023;'
): TraitAccessors {
  return {
    add: createAddFunction[type](schema),
    set: createSetFunction[type](schema, locate),
    get: createGetFunction[type](schema, locate),
    getInto: createGetIntoFunction[type](schema, locate),
    remove: createReleaseFunction(schema) ?? noop,
    cursor: type === 'soa' ? createCursorCompiler(schema) : undefined,
  };
}
