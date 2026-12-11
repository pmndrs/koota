import type { TraitAccessors } from '../trait/types';
import { createCursorCompiler } from './cursors';
import { getStride, isRequired } from './schema';
import { createColumn, createReleaseFunction, growColumns } from './stores';
import type {
  AddAccessor,
  GetAccessor,
  GetIntoAccessor,
  Schema,
  SetAccessor,
  StoreType,
} from './types';

/** Unrolls a statement for each tuple element, since the stride is fixed per trait. */
function unroll(stride: number, statement: (c: number) => string): string {
  return Array.from({ length: stride }, (_, c) => statement(c)).join(' ');
}

// Keys only appear as property names, so shared scratch locals cannot collide.
// Set runs only for members, so add has already created their pages.
/** Source that writes the keys a value has at page p and offset o and returns whether one changed. */
function compileSoASet(schema: Schema, locate: string): string {
  const keys = Object.keys(schema);
  let hasTuple = false;
  const writes = keys
    .map((key) => {
      const stride = getStride(schema, key);
      if (stride === 0) {
        return `if ('${key}' in value && (c = store.${key}[p])[o] !== (v = value.${key})) { c[o] = v; changed = true; }`;
      }
      hasTuple = true;
      // Diff each element so writing an equal tuple reports no change.
      return `if ('${key}' in value) { c = store.${key}[p]; v = value.${key}; b = o * ${stride}; ${unroll(
        stride,
        (i) => `if (c[b + ${i}] !== v[${i}]) { c[b + ${i}] = v[${i}]; changed = true; }`
      )} }`;
    })
    .join('\n    ');

  return `${locate}
        var changed = false, c, v${hasTuple ? ', b' : ''};
        ${writes}
        return changed;`;
}

function createSoASetFunction(schema: Schema, locate: string): SetAccessor {
  return new Function('ctx', 'index', 'store', 'value', compileSoASet(schema, locate)) as SetAccessor;
}

/**
 * A writer of a schema record by one index, compiled around the rows and the store it writes, as
 * the reader below is.
 */
export function createRowSetter(
  schema: Schema,
  locate: string,
  rows: unknown,
  store: unknown,
  moved?: unknown
): (index: number, value: unknown) => boolean {
  return new Function(
    'rows',
    'store',
    'moved',
    `return function (index, value) { ${compileSoASet(schema, locate)} };`
  )(rows, store, moved);
}

/** Source that writes every key at page p and offset o, from value or its schema default. */
function compileSoAWrites(schema: Schema): string {
  return Object.keys(schema)
    .map((key, k) => {
      const field = (schema as Record<string, unknown>)[key];
      const source = `value != null && '${key}' in value ? value.${key}`;
      const stride = getStride(schema, key);
      if (stride === 0) {
        const fallback = typeof field === 'function' ? `schema.${key}()` : `schema.${key}`;
        return `store.${key}[p][o] = ${source} : ${fallback};`;
      }
      return `var c${k} = store.${key}[p], v${k} = ${source} : schema.${key}, b${k} = o * ${stride}; ${unroll(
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
  return new Function(
    'schema',
    `return function (store, p, o, value) { ${compileSoAWrites(schema)} };`
  )(schema);
}

/** Creates the entity's pages if needed, then writes every key from value or its schema default. */
function createSoAAddFunction(schema: Schema): AddAccessor {
  const keys = Object.keys(schema);
  // Pages for every key are created together, so the first key stands in for all of them.
  // Only the world's first leased page starts short. Later pages need no growth.
  const pages = keys
    .map((key) => `store.${key}[p] = createColumn(schema.${key}, capacity);`)
    .join(' ');
  const writes = compileSoAWrites(schema);

  // Outlining first writes keeps page allocation out of the generated initializer's inlining budget.
  return new Function(
    'schema',
    'createColumn',
    'growColumns',
    `
      function ensurePage(ctx, store, p, o, page) {
        var capacity = p === ctx.entityIndex.ownedPages[0] ? 1 << (32 - Math.clz32(o | 63)) : 1024;
        if (!page) { ${pages} }
        else growColumns(schema, store, p, capacity);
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
  )(schema, createColumn, growColumns) as AddAccessor;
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
  store: unknown,
  moved?: unknown
): (index: number, out?: Record<string, unknown>) => unknown {
  return new Function(
    'rows',
    'store',
    'moved',
    `return function (index, out) {
        ${locate}
        if (out === undefined) { ${compileSoASnapshot(schema)} }
        ${compileSoAFill(schema)}
      };`
  )(rows, store, moved);
}

/** Prepare one complete value with add semantics without allocating or changing storage. */
export function createInitializer(schema: Schema): (value: unknown) => any {
  if (typeof schema === 'function') return (value) => value ?? schema();
  const keys = Object.keys(schema);
  if (keys.length === 0) return () => undefined;

  const fields = keys.map((key, k) => `${JSON.stringify(key)}: v${k}`);
  return new Function(
    'schema',
    `return function (value) { ${createInitializerReads(schema, keys)} return { ${fields.join(', ')} }; };`
  )(schema);
}

/** Read defaults, overrides and tuple elements into locals before writing any field. */
export function createInitializerReads(schema: Schema, keys: string[]) {
  return keys
    .map((key, k) => {
      const name = JSON.stringify(key);
      const field = (schema as Record<string, unknown>)[key];
      const fallback = `schema[${name}]${typeof field === 'function' ? '()' : ''}`;
      let read = `var v${k} = value != null && ${name} in value ? value[${name}] : ${fallback};`;
      const stride = getStride(schema, key);
      if (stride !== 0) {
        read += ` v${k} = [${Array.from({ length: stride }, (_, c) => `v${k}[${c}]`).join(', ')}];`;
      }
      return read;
    })
    .join('\n');
}

/**
 * Source that returns a new record of the values at page p and offset o. Tuples are copied into
 * fresh arrays, so the result never aliases storage.
 */
function compileSoASnapshot(schema: Schema): string {
  const keys = Object.keys(schema);
  const pages = keys
    .map((key, k) => {
      const stride = getStride(schema, key);
      return stride === 0 ? '' : `var c${k} = store.${key}[p], b${k} = o * ${stride};`;
    })
    .join(' ');
  const fields = keys.map((key, k) => {
    const stride = getStride(schema, key);
    if (stride === 0) return `${key}: store.${key}[p][o]`;
    return `${key}: [${Array.from({ length: stride }, (_, c) => `c${k}[b${k} + ${c}]`).join(', ')}]`;
  });
  return `${pages}
        return { ${fields.join(', ')} };`;
}

/**
 * Source that fills the caller's record out with the values at page p and offset o and returns
 * it. Tuples are copied into the arrays it already holds, so nothing is allocated.
 */
function compileSoAFill(schema: Schema): string {
  const writes = Object.keys(schema)
    .map((key, k) => {
      const stride = getStride(schema, key);
      if (stride === 0) return `out.${key} = store.${key}[p][o];`;
      return `var c${k} = store.${key}[p], b${k} = o * ${stride}, d${k} = out.${key}; ${unroll(
        stride,
        (c) => `d${k}[${c}] = c${k}[b${k} + ${c}];`
      )}`;
    })
    .join(' ');
  return `${writes}
        return out;`;
}

function createSoAGetFunction(schema: Schema, locate: string): GetAccessor {
  return new Function(
    'ctx',
    'index',
    'store',
    `${locate}
        ${compileSoASnapshot(schema)}`
  ) as GetAccessor;
}

/** Kept apart from get so snapshot reads stay as small as possible. */
function createSoAGetIntoFunction(schema: Schema, locate: string): GetIntoAccessor {
  return new Function(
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
  const fields = Object.keys(schema).map((key) => {
    const field = (schema as Record<string, unknown>)[key];
    const stride = getStride(schema, key);
    if (isRequired(field)) return `${key}: undefined`;
    if (stride === 0) {
      return `${key}: ${typeof field === 'function' ? `schema.${key}()` : `schema.${key}`}`;
    }
    return `${key}: [${Array.from({ length: stride }, (_, c) => `schema.${key}[${c}]`).join(', ')}]`;
  });

  return new Function('schema', `return function () { return { ${fields.join(', ')} }; };`)(schema);
}

function createAoSSetFunction(_schema: Schema): SetAccessor {
  return (_ctx, index, store, value) => {
    const page = store[index >>> 10],
      o = index & 1023;
    if (value === page[o]) return false;
    page[o] = value;
    return true;
  };
}

function createAoSAddFunction(schema: Schema): AddAccessor {
  return (_ctx, index, store, value) => {
    const p = index >>> 10;
    if (!store[p]) store[p] = [];
    store[p][index & 1023] = value ?? (schema as () => unknown)();
  };
}

export const readAoS: GetAccessor = (_ctx, index, store) => store[index >>> 10][index & 1023];

export const noop = () => undefined;

const createAddFunction: Record<StoreType, (schema: Schema) => AddAccessor> = {
  soa: createSoAAddFunction,
  aos: createAoSAddFunction,
  tag: () => noop,
};

const createSetFunction: Record<StoreType, (schema: Schema, locate: string) => SetAccessor> = {
  soa: createSoASetFunction,
  aos: createAoSSetFunction,
  tag: () => () => false,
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

/**
 * Whether a value that is absent or an object can be stored as it is. Scalar defaults run no user
 * code and nothing in them can throw, and a tag stores nothing, so such a trait can be added to
 * a new entity with nothing prepared first.
 */
export function storesDirectly(schema: Schema, type: StoreType): boolean {
  if (type === 'tag') return true;
  return (
    type === 'soa' &&
    Object.values(schema).every(
      (field) => typeof field !== 'function' && !Array.isArray(field) && !isRequired(field)
    )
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
