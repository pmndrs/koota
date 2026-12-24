import { compileRowLookup } from '../archetype/row-pages';
import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { ENTITY_ID_MASK } from '../entity/handle';
import { NumericField } from './numeric';
import { getStride } from './schema';
import { $pages, createPage } from './stores';
import type { Trait } from '../trait/types';
import type { CursorCompiler, CursorKind, CursorSet, Schema } from './types';

/** What a cursor needs to know of a field's column. The array names the kind of array it is. */
type CursorColumn = { growing: boolean; narrows: boolean; array: string };

/**
 * What each source compiled to, by its text. Traits whose cursors come to the same source share
 * one class. V8 already gives every closure of one source the same feedback, so a class for each
 * trait would only add a shape for code V8 cannot tell apart. Shared code that many traits reach,
 * such as a function handed their tuple cursors, would then see more shapes than V8 tracks.
 * Whatever a source is bound to has to follow from its text.
 */
const compiled = new Map<string, unknown>();

function compileOnce<T>(source: string, bound?: Map<string, unknown>): T {
  let result = compiled.get(source);
  if (result === undefined) {
    result = bound
      ? compileFunction(...bound.keys(), source)(...bound.values())
      : compileFunction(source)();
    compiled.set(source, result);
  }
  return result as T;
}

/** The name the sources that use a tuple cursor class are bound to it by. */
const tupleNames = new Map<unknown, string>();

/**
 * Source for the loop over sparse pages, which belongs to this storage along with the cursors it
 * drives. An entity id names a page and a slot in it, kept in the locals pg and off, and the bind
 * and the step are written against them. Each stretch of entities on one page runs in an inner
 * loop, where whatever the bind bound never changes, so V8 reads it once per stretch instead of
 * once per entity. The entity that ends a stretch is carried into the next one, which keeps
 * scattered lists cheap. The index is kept an integer so stepping it needs no overflow check.
 * The source walks `entities` up to `length`, which must be at least one.
 */
export function compileSparseLoop(bind: string, step: string): string {
  return `
    var i = 0, entity = entities[0], eid = entity & ${ENTITY_ID_MASK};
    walk: for (;;) {
      var pg = eid >>> 10;
      ${bind}
      do {
        var off = eid & 1023;
        ${step}
        if ((i = (i + 1) | 0) === length) break walk;
        entity = entities[i]; eid = entity & ${ENTITY_ID_MASK};
      } while (eid >>> 10 === pg);
    }`;
}

/** Source that reads a stored record from its page inside the sparse loop. */
export function compileSparseRecord(index: number, store: string, record: string) {
  return {
    bind: `var records${index} = ${store}[pg];`,
    read: `var ${record} = records${index}[off];`,
  };
}

/**
 * A write that runs a statement when it changes the stored value. The value is compared after
 * the typed array has rounded or wrapped it.
 */
function trackedWrite(target: string, value: string, then: string, narrows: boolean) {
  if (narrows) {
    return `{
      const before = ${target};
      if (before !== ${value}) {
        ${target} = ${value};
        if (before !== ${target}) { ${then} }
      }
    }`;
  }
  return `if (${target} !== ${value}) { ${target} = ${value}; ${then} }`;
}

export function createCursorCompiler(schema: Schema, table = false): CursorCompiler {
  const keys = Object.keys(schema);
  const strides = keys.map((key) => getStride(schema, key));
  const columns = keys.map((key): CursorColumn => {
    const field = (schema as Record<string, unknown>)[key];
    const numeric = field instanceof NumericField;
    return {
      growing: table && numeric,
      narrows: numeric && field.array !== Float64Array,
      array: numeric ? field.array.name : 'Array',
    };
  });
  // No schema field can shadow an internal slot, including fields that begin with dollars.
  let prefix = '$';
  while (keys.some((key) => key.startsWith(prefix))) prefix += '$';

  let Cursors: (new () => CursorSet) | undefined;
  let Fixed: (new () => object) | undefined;
  let Copy: (new () => object) | undefined;
  const Lookups: Partial<Record<CursorKind | 'read', new (...bound: unknown[]) => object>> = {};
  let readCopy: CursorCompiler['readCopy'] | undefined;
  let reader: CursorCompiler['createReader'] | undefined;
  let tableReader: CursorCompiler['createTableReader'] | undefined;
  return {
    create() {
      Cursors ??= compileCursorSetClass(keys, strides, columns, prefix);
      return new Cursors();
    },
    createFixed() {
      if (Fixed === undefined) {
        const bound = new Map<string, unknown>();
        Fixed = compileOnce<new () => object>(
          `
          ${createCursorClassSource(bound, 'Fixed', keys, strides, columns, prefix, 'write', true)}
          return Fixed;`,
          bound
        );
      }
      return new Fixed();
    },
    createLookup(kind, store, tell) {
      const Lookup = (Lookups[kind] ??= compileLookupClass(keys, strides, columns, prefix, kind));
      const lists = store as Record<string, unknown>;
      return new Lookup(tell, ...keys.map((key) => lists[key]));
    },
    compileLookup(cursor, page, offset) {
      const init: string[] = [];
      const seek: string[] = [];
      // Only scalar fields read the place the cursor itself keeps.
      if (strides.some((stride) => stride === 0))
        seek.push(`${cursor}.${prefix}p = ${page}; ${cursor}.${prefix}o = ${offset};`);
      keys.forEach((_, k) => {
        if (strides[k] === 0) return;
        const tuple = `${cursor}t${k}`;
        init.push(`var ${tuple} = ${cursor}.${prefix}t${k};`);
        seek.push(`${tuple}.${prefix}p = ${page}; ${tuple}.${prefix}b = ${offset} * ${strides[k]};`);
      });
      return { init: init.join(' '), seek: seek.join(' '), entity: `${cursor}.${prefix}e` };
    },
    createCopy() {
      Copy ??= compileCopyClass(keys, strides, prefix);
      return new Copy();
    },
    readCopy(ctx, index, store, copy) {
      readCopy ??= compileFunction(
        'ctx',
        'index',
        'store',
        'copy',
        `${table ? compileRowLookup('ctx.archetypes.rows') : 'var p = index >>> 10, o = index & 1023;'}
         ${this.compileCopy('copy', 'store', 'p', 'o')}`
      ) as CursorCompiler['readCopy'];
      readCopy(ctx, index, store, copy);
    },
    compileCopy(copy, store, page, offset) {
      return keys
        .map((key, k) => {
          const column = `${store}[${JSON.stringify(key)}][${page}]`;
          const stride = strides[k];
          if (stride === 0) return `${copy}.${prefix}v${k} = ${column}[${offset}];`;
          return Array.from(
            { length: stride },
            (_, c) => `${copy}.${prefix}v${k}[${c}] = ${column}[${offset} * ${stride} + ${c}];`
          ).join(' ');
        })
        .join(' ');
    },
    createReader(store, visit) {
      if (reader === undefined) {
        const source = this.compile('record', 'store');
        const bound = new Map<string, unknown>();
        reader = compileOnce<CursorCompiler['createReader']>(
          `
          ${createCursorClassSource(bound, 'Read', keys, strides, columns, prefix, 'read')}
          return function (store, visit) {
            var record = new Read();
            return function read(entities) {
              var length = entities.length;
              if (length === 0) return;
              ${source.init}
              ${compileSparseLoop(source.bind, `${source.seek} visit(record, i);`)}
            };
          };`,
          bound
        );
      }
      return reader(store, visit);
    },
    createTableReader(rows, store, visit) {
      if (tableReader === undefined) {
        const source = this.compile('record', 'store', 'tp', 'row');
        const first = JSON.stringify(keys[0]);
        const bound = new Map<string, unknown>([
          ['$pages', $pages],
          ['createPage', createPage],
        ]);
        tableReader = compileOnce<CursorCompiler['createTableReader']>(
          `
          ${createCursorClassSource(bound, 'Read', keys, strides, columns, prefix, 'read')}
          return function (rows, store, visit) {
            var record = new Read();
            var first = store[${first}];
            ${source.hoist}
            return function read(entities) {
              var length = entities.length;
              if (length === 0) return;
              ${source.init}
              var i = 0, entity = entities[0], eid = entity & ${ENTITY_ID_MASK};
              walk: for (;;) {
                var pg = eid >>> 10;
                var ids = rows[pg];
                for (;;) {
                  var slot = (eid & 1023) << 1, tp = ids[slot], row = ids[slot + 1];
                  if (tp !== 0 && first[tp] !== undefined) {
                    ${source.bind}
                    for (;;) {
                      ${source.seek}
                      visit(record, i);
                      if ((i = (i + 1) | 0) === length) break walk;
                      entity = entities[i]; eid = entity & ${ENTITY_ID_MASK};
                      if (eid >>> 10 !== pg) continue walk;
                      slot = (eid & 1023) << 1;
                      if (ids[slot] !== tp) break;
                      row = ids[slot + 1];
                    }
                  } else {
                    for (;;) {
                      visit(undefined, i);
                      if ((i = (i + 1) | 0) === length) break walk;
                      entity = entities[i]; eid = entity & ${ENTITY_ID_MASK};
                      if (eid >>> 10 !== pg) continue walk;
                      slot = (eid & 1023) << 1;
                      if (ids[slot] !== tp) break;
                    }
                  }
                }
              }
            };
          };`,
          bound
        );
      }
      return tableReader(rows, store, visit);
    },
    compilePool(cursor, store, pool) {
      const stored: string[] = [];
      const tuples: string[] = [];
      keys.forEach((key, k) => {
        const column = `${store}[${JSON.stringify(key)}][pg]`;
        if (strides[k] === 0) stored.push(`${cursor}.${prefix}${k} = ${column};`);
        else {
          stored.push(`${cursor}.${prefix}t${k}.${prefix}a = ${column};`);
          tuples.push(`var ${cursor}t${k} = ${cursor}.${prefix}t${k};`);
        }
      });
      // A cursor's columns start out null, so the first one says whether its page was ever met.
      const first = strides[0] === 0 ? `${prefix}0` : `${prefix}t0.${prefix}a`;
      return `${cursor} = ${pool}[pg]; if (${cursor}.${first} === null) { ${stored.join(' ')} } ${tuples.join(' ')}`;
    },
    compile(cursor, store, page = 'pg', offset = 'off') {
      let hoist = '';
      const init: string[] = [];
      const bind: string[] = [];
      const seek: string[] = [];
      if (strides.some((stride) => stride === 0)) seek.push(`${cursor}.${prefix}o = ${offset};`);

      // Scalar fields of a growing table share one page with tables. Other columns bind directly.
      if (columns.some((column, k) => column.growing && strides[k] === 0)) {
        hoist = `var ${cursor}pages = ${store}[$pages];`;
        bind.push(
          `var ${cursor}page = ${cursor}pages[${page}] ??= createPage(${store}, ${page});`,
          `${cursor}.${prefix}page = ${cursor}page;`
        );
      }
      keys.forEach((key, k) => {
        const column = `${store}[${JSON.stringify(key)}][${page}]`;
        if (strides[k] === 0) {
          if (!columns[k].growing) bind.push(`${cursor}.${prefix}${k} = ${column};`);
          return;
        }
        // A tuple cursor takes its column when the walk binds and the index of its row's first
        // element when the walk moves. The elements stay where they are. A walk holds back
        // whatever would grow a column, so the one it bound stays the column until it ends.
        const tuple = `${cursor}t${k}`;
        init.push(`var ${tuple} = ${cursor}.${prefix}t${k};`);
        bind.push(`${tuple}.${prefix}a = ${column};`);
        seek.push(`${tuple}.${prefix}b = ${offset} * ${strides[k]};`);
      });
      return {
        hoist,
        init: init.join(' '),
        bind: bind.join(' '),
        seek: seek.join(' '),
        changed: `${cursor}.${prefix}changed`,
      };
    },
  };
}

/**
 * The set is a class of its own, so each of its fields only ever holds one cursor class. V8 then
 * knows a cursor's shape from the field it was read from, and a walk runs without checking it.
 * An object literal would share its hidden class with every literal of the same keys.
 */
function compileCursorSetClass(
  keys: string[],
  strides: number[],
  columns: CursorColumn[],
  prefix: string
): new () => CursorSet {
  const bound = new Map<string, unknown>();
  return compileOnce(
    `
    ${createCursorClassSource(bound, 'Write', keys, strides, columns, prefix, 'write')}
    ${createCursorClassSource(bound, 'Plain', keys, strides, columns, prefix, 'plain')}
    ${createCursorClassSource(bound, 'Read', keys, strides, columns, prefix, 'read')}
    function Cursors() { this.write = new Write(); this.plain = new Plain(); this.read = new Read(); }
    return Cursors;`,
    bound
  );
}

/**
 * A copy holds one row's values in slots of its own and hands them out through getters, so it is
 * read only like a read cursor. A tuple field hands out a tuple cursor over the copy's own array.
 * The values sit past the fifth slot, clear of the slots a walk writes on its row cursors for
 * every entity. V8 would otherwise load a value there again for each one.
 */
function compileCopyClass(keys: string[], strides: number[], prefix: string): new () => object {
  const bound = new Map<string, unknown>();
  const slots = [0, 1, 2, 3, 4].map((pad) => hidden(`${prefix}pad${pad}`, '0'));
  strides.forEach((stride, k) =>
    slots.push(hidden(`${prefix}v${k}`, stride === 0 ? '0' : `[${'0,'.repeat(stride)}]`))
  );
  const fields = keys.map((key, k) => {
    let get = `return this.${prefix}v${k};`;
    if (strides[k] !== 0) {
      const Tuple = ensureTupleClass(
        bound,
        'Array',
        strides[k],
        `this.${prefix}a`,
        '',
        prefix,
        'read'
      );
      slots.push(hidden(`${prefix}t${k}`, `new ${Tuple}(this, this.${prefix}v${k})`));
      get = `return this.${prefix}t${k};`;
    }
    return fieldAccessors(key, get);
  });
  return compileOnce(
    `
    function CopyFieldSet() { ${fields.join(' ')} }
    var CopyFields = new CopyFieldSet();
    function Copy() {
      ${slots.join(' ')}
      Object.defineProperties(this, CopyFields);
    }
    return Copy;`,
    bound
  );
}

/**
 * A lookup cursor is one a read by entity hands out. It stays on its row until the next lookup,
 * with no callback to end after, so every write goes straight to storage.
 *
 * The cursor keeps each field's columns, as the store lists them, and names its row by a place
 * in that list and an offset there: the archetype and the row for a table trait and the page and
 * slot of the entity id for any other. So one class serves both storages, a lookup stores two
 * numbers however many scalar fields the trait has, and a column that grows under the cursor is
 * still found. A tuple field's columns are kept by its tuple cursor, which is told its place by
 * the same lookup.
 *
 * A write cursor tells of each write that changes a value, for the entity the lookup left on it.
 * A tuple written whole tells once.
 *
 * The lists of columns and what a write cursor tells are given once, to the constructor, so V8
 * takes them as constants of the cursor.
 */
function compileLookupClass(
  keys: string[],
  strides: number[],
  columns: CursorColumn[],
  prefix: string,
  kind: CursorKind | 'read'
): new (...bound: unknown[]) => object {
  const tell = (owner: string) => `${owner}.${prefix}tell(${owner}.${prefix}e);`;
  const bound = new Map<string, unknown>();
  const owner = JSON.stringify(['Lookup', keys, strides, columns, prefix]);
  const slots: string[] = [];
  const accessors = keys.map((key, k) => {
    const narrows = columns[k].narrows;
    const column = (owner: string) => `${owner}.${prefix}${k}[${owner}.${prefix}p]`;
    const stride = strides[k];
    let get = `return ${column('this')}[this.${prefix}o];`;
    let set =
      kind === 'write'
        ? `var p = ${column('this')}, o = this.${prefix}o; ${trackedWrite('p[o]', 'v', tell('this'), narrows)}`
        : `${column('this')}[this.${prefix}o] = v;`;
    if (stride === 0) slots.push(hidden(`${prefix}${k}`, `l${k}`));
    else {
      const Tuple = ensureTupleClass(
        bound,
        kind === 'write' ? owner : columns[k].array,
        stride,
        `this.${prefix}a[this.${prefix}p]`,
        `this.${prefix}b`,
        prefix,
        kind,
        narrows,
        `var c = this.${prefix}c; ${tell('c')}`
      );
      slots.push(hidden(`${prefix}t${k}`, `new ${Tuple}(this, l${k})`));
      get = `return this.${prefix}t${k};`;
      set = '';
    }
    return fieldAccessors(key, get, kind === 'read' ? '' : set);
  });
  // What a lookup stores sits past the first three slots, clear of the offsets V8 uses for array
  // length and typed array buffers.
  while (slots.length < 3) slots.push(hidden(`${prefix}pad${slots.length}`, '0'));
  slots.push(hidden(`${prefix}p`, '0'), hidden(`${prefix}o`, '0'));
  if (kind === 'write') slots.push(hidden(`${prefix}e`, '0'), hidden(`${prefix}tell`, 'tell'));
  return compileOnce(
    `
    function LookupFieldSet() { ${accessors.join(' ')} }
    var LookupFields = new LookupFieldSet();
    function Lookup(tell, ${keys.map((_, k) => `l${k}`).join(', ')}) {
      ${slots.join(' ')}
      Object.defineProperties(this, LookupFields);
    }
    return Lookup;`,
    bound
  );
}

/**
 * Source that gives a field set the accessors of one schema field. A read cursor has no setter,
 * so a write to one of its fields throws in strict code. A tuple field has none either. Its
 * tuple cursor takes the writes.
 */
function fieldAccessors(key: string, get: string, set = '') {
  return `this[${JSON.stringify(key)}] = {
    get: function () { ${get} },${set === '' ? '' : `\n    set: function (v) { ${set} },`}
    enumerable: true,
  };`;
}

/** Source that gives the object under construction a slot its field names cannot reach. */
function hidden(slot: string, value: string) {
  return `Object.defineProperty(this, '${slot}', { value: ${value}, writable: true, enumerable: false, configurable: false });`;
}

/**
 * Source for the class of the cursor a tuple field hands out. A tuple is stored as elements of
 * one column, so storage has no array of its own to hand over. The tuple cursor reads and writes
 * those elements in place: each through a property named by its index, as in $0, any through at
 * and set, and the whole tuple through read and write. Its array and offset say where the tuple
 * is stored, for code that works on the column directly.
 *
 * An index itself cannot name an element. V8 keeps accessors under integer keys in a dictionary
 * and never inlines them, while a name such as $0 is an ordinary property.
 *
 * Whoever moves the trait cursor moves the tuple cursor with it, by storing where the row's
 * first element is. That is one store for each tuple field and nothing for its elements. The
 * tuple cursor keeps that place itself, so each of its accessors is small enough that V8 always
 * inlines it. The column and the base, which is the index of the first element, are expressions
 * written against the tuple cursor.
 *
 * A read cursor has no setters and no set or write. A write cursor runs the given statement
 * when a write changes a stored value, once for a tuple written whole.
 *
 * Tuple fields whose class comes to the same source share it, whichever trait they belong to, so
 * code handed the tuple cursors of many traits sees few shapes. The separate text keeps apart
 * what must not share. Columns of another kind of array would have every element read tell the
 * kinds apart. The write cursors of another trait raise their flag on a cursor of another class.
 * Returns the name the class is bound by, for the source that makes the tuple cursors.
 */
function ensureTupleClass(
  bound: Map<string, unknown>,
  separate: string,
  stride: number,
  column: string,
  base: string,
  prefix: string,
  kind: CursorKind | 'read',
  narrows = false,
  then = ''
) {
  // Sixteen elements hold a matrix of four by four. A longer tuple is reached by index alone.
  if (stride > 16)
    return ensureLongTupleClass(bound, separate, stride, column, base, prefix, kind, narrows, then);
  const elements = Array.from({ length: stride }, (_, e) => e);
  const index = (e: number | string) => (base === '' ? `${e}` : e === 0 ? base : `${base} + ${e}`);
  const put = (e: number | string) =>
    kind === 'write'
      ? `var p = ${column}, n = ${index(e)}; ${trackedWrite('p[n]', 'v', then, narrows)}`
      : `${column}[${index(e)}] = v;`;
  // Development builds reject an index outside the tuple, which would reach another row.
  const check = assertsEnabled
    ? `if ((i >>> 0) !== i || i >= ${stride}) throw new RangeError('Koota: [TUPLE_INDEX] Index ' + i + ' is outside a tuple of ${stride}.');`
    : '';
  const length = lengthCheck(stride);
  // The copies read the column and the base once and name each element from them.
  const locals = `var p = ${column}${base === '' ? '' : `, b = ${base}`}`;
  const slot = (e: number) => (base === '' ? `${e}` : e === 0 ? 'b' : `b + ${e}`);
  const local = (e: number) => `p[${slot(e)}]`;
  // A tracked write reads each given element once and names its place in the column once.
  const tracked = (e: number) =>
    `n = ${slot(e)}; x = v[${e}]; ${trackedWrite('p[n]', 'x', 'd = true;', narrows)}`;
  const members = [
    `array: { get: function () { return ${column}; } },`,
    `offset: { get: function () { return ${base === '' ? '0' : base}; } },`,
    `at: { value: function (i) { ${check} return ${column}[${index('i')}]; } },`,
    // Code compiled with an index it has shown to be inside the tuple reads and writes with no
    // check, as a named element does.
    `$at: { value: function (i) { return ${column}[${index('i')}]; } },`,
    // The copy into a new array is a method of its own. Inside read it would more than double the
    // code a walk takes in with every read into an array of the caller's, and V8 then stops
    // moving the walk's checks out of its loop.
    `read: { value: function (out) {
      if (out === undefined) return this.${prefix}copy();
      ${locals};
      ${elements.map((e) => `out[${e}] = ${local(e)};`).join(' ')}
      return out;
    } },`,
    `${prefix}copy: { value: function () {
      ${locals};
      return [${elements.map(local).join(', ')}];
    } },`,
  ];
  if (kind !== 'read') {
    members.push(
      `set: { value: function (i, v) { ${check} ${put('i')} } },`,
      `$set: { value: function (i, v) { ${put('i')} } },`,
      `write: { value: function (v) {
      ${length}
      ${locals}${kind === 'write' ? ', d = false, n, x' : ''};
      ${elements.map((e) => (kind === 'write' ? tracked(e) : `${local(e)} = v[${e}];`)).join(' ')}
      ${kind === 'write' ? `if (d) { ${then} }` : ''}
    } },`
    );
  }
  elements.forEach((e) => {
    const set = kind === 'read' ? '' : `set: function (v) { ${put(e)} },`;
    members.push(`$${e}: { get: function () { return ${column}[${index(e)}]; }, ${set} },`);
  });
  // An index would otherwise read nothing or add a property to the cursor, so development builds
  // say what to use instead. Every build rejects a new property.
  if (assertsEnabled) {
    const misuse = `function () { throw new TypeError('Koota: [TUPLE_CURSOR] A tuple field hands out a cursor, not an array. Use $0 for the first element, at(index) and set(index, value), or copy the tuple with read().'); }`;
    elements.forEach((e) => members.push(`${e}: { get: ${misuse}, set: ${misuse} },`));
  }
  // The base is written for every row, so it sits past the first three slots, clear of the
  // offsets V8 uses for array length and typed array buffers. A lookup also stores the page.
  const slots = [
    hidden(`${prefix}a`, 'a'),
    hidden(`${prefix}c`, 'c'),
    hidden(`${prefix}pad`, '0'),
    hidden(`${prefix}b`, '0'),
    hidden(`${prefix}p`, '0'),
  ];
  const source = `${JSON.stringify(separate)};
    function Tuple(c, a) { ${slots.join(' ')} Object.preventExtensions(this); }
    Object.defineProperties(Tuple.prototype, { ${members.join('\n      ')} });
    return Tuple;`;
  const Tuple = compileOnce(source);
  let name = tupleNames.get(Tuple);
  if (name === undefined) tupleNames.set(Tuple, (name = `T${tupleNames.size}`));
  bound.set(name, Tuple);
  return name;
}

/**
 * The tuple cursor of a long tuple. It has the methods of any tuple cursor and no accessor for
 * each element, so a tuple of any length gives it the same few properties. A cursor with an
 * accessor for each of hundreds of elements leaves the fast properties V8 keeps for a small
 * object. Its copies loop over the elements, since writing each one out would make a function too
 * large for V8 to inline.
 */
function ensureLongTupleClass(
  bound: Map<string, unknown>,
  separate: string,
  stride: number,
  column: string,
  base: string,
  prefix: string,
  kind: CursorKind | 'read',
  narrows: boolean,
  then: string
) {
  const index = base === '' ? 'i' : `${base} + i`;
  const check = assertsEnabled
    ? `if ((i >>> 0) !== i || i >= ${stride}) throw new RangeError('Koota: [TUPLE_INDEX] Index ' + i + ' is outside a tuple of ${stride}.');`
    : '';
  const length = lengthCheck(stride);
  const locals = `var p = ${column}, b = ${base === '' ? '0' : base}`;
  const members = [
    `array: { get: function () { return ${column}; } },`,
    `offset: { get: function () { return ${base === '' ? '0' : base}; } },`,
    `at: { value: function (i) { ${check} return ${column}[${index}]; } },`,
    // Code compiled with an index it has shown to be inside the tuple reads and writes with no
    // check, as a named element does.
    `$at: { value: function (i) { return ${column}[${index}]; } },`,
    `read: { value: function (out) {
      ${locals};
      if (out === undefined) out = new Array(${stride});
      for (var e = 0; e < ${stride}; e++) out[e] = p[b + e];
      return out;
    } },`,
  ];
  if (kind !== 'read') {
    const put =
      kind === 'write'
        ? `var p = ${column}, n = ${index}; ${trackedWrite('p[n]', 'v', then, narrows)}`
        : `${column}[${index}] = v;`;
    const store =
      kind === 'write'
        ? `n = b + e; x = v[e]; ${trackedWrite('p[n]', 'x', 'd = true;', narrows)}`
        : 'p[b + e] = v[e];';
    members.push(
      `set: { value: function (i, v) { ${check} ${put} } },`,
      `$set: { value: function (i, v) { ${put} } },`,
      `write: { value: function (v) {
      ${length}
      ${locals}${kind === 'write' ? ', d = false, n, x' : ''};
      for (var e = 0; e < ${stride}; e++) { ${store} }
      ${kind === 'write' ? `if (d) { ${then} }` : ''}
    } },`
    );
  }
  // The first index stands for them all, so the mistake is named without a member for each.
  if (assertsEnabled) {
    const misuse = `function () { throw new TypeError('Koota: [TUPLE_CURSOR] A tuple field hands out a cursor, not an array. Use at(index) and set(index, value), or copy the tuple with read().'); }`;
    members.push(`0: { get: ${misuse}, set: ${misuse} },`);
  }
  const slots = [
    hidden(`${prefix}a`, 'a'),
    hidden(`${prefix}c`, 'c'),
    hidden(`${prefix}pad`, '0'),
    hidden(`${prefix}b`, '0'),
    hidden(`${prefix}p`, '0'),
  ];
  const source = `${JSON.stringify(separate)};
    function Tuple(c, a) { ${slots.join(' ')} Object.preventExtensions(this); }
    Object.defineProperties(Tuple.prototype, { ${members.join('\n      ')} });
    return Tuple;`;
  const Tuple = compileOnce(source);
  let name = tupleNames.get(Tuple);
  if (name === undefined) tupleNames.set(Tuple, (name = `T${tupleNames.size}`));
  bound.set(name, Tuple);
  return name;
}

/**
 * Source that has development builds reject a tuple written whole from a value of another length,
 * which would leave elements unset or be cut short.
 */
function lengthCheck(stride: number) {
  return assertsEnabled
    ? `if (v.length !== ${stride}) throw new RangeError('Koota: [TUPLE_LENGTH] A tuple of ${stride} was given one of ' + v.length + '.');`
    : '';
}

/**
 * Answers the Vite plugin's output, which copies a tuple field straight from its column. Each copy
 * is the one the field's cursor makes, taking the column and the row in place of the cursor. Read
 * fills the array it is given, copy makes one and write stores one. A field that holds no tuple
 * has none. It is no public API.
 *
 * Fields of one length whose columns are one kind of array share a copy, as they share the class
 * of their cursors.
 */
export function createTupleCopy(trait: Trait, key: string, kind: 'read' | 'copy' | 'write') {
  const schema = trait.schema as Schema;
  const stride = typeof schema === 'function' ? 0 : getStride(schema, key);
  if (stride === 0) return;
  const field = (schema as Record<string, unknown>)[key];
  const array = field instanceof NumericField ? field.array.name : 'Array';
  // A long tuple is copied in a loop, as its cursor copies it.
  const long = stride > 16;
  const elements = Array.from({ length: stride }, (_, e) => (e === 0 ? 'p[b]' : `p[b + ${e}]`));
  const each = (step: (element: string, e: number | string) => string) =>
    long
      ? `for (var e = 0; e < ${stride}; e++) { ${step('p[b + e]', 'e')} }`
      : elements.map(step).join(' ');
  const fill = each((element, e) => `out[${e}] = ${element};`);
  // A row's elements sit one after the other, from the row times the length on.
  const base = `var b = r * ${stride};`;
  const copy = {
    read: `function (p, r, out) { ${base} ${fill} return out; }`,
    copy: long
      ? `function (p, r) { ${base} var out = new Array(${stride}); ${fill} return out; }`
      : `function (p, r) { ${base} return [${elements.join(', ')}]; }`,
    write: `function (p, r, v) { ${lengthCheck(stride)} ${base} ${each((element, e) => `${element} = v[${e}];`)} }`,
  };
  return compileOnce<(...args: unknown[]) => unknown>(
    `${JSON.stringify(array)}; return ${copy[kind]};`
  );
}

function createCursorClassSource(
  bound: Map<string, unknown>,
  Cursor: string,
  keys: string[],
  strides: number[],
  columns: CursorColumn[],
  prefix: string,
  kind: CursorKind | 'read',
  fixed = false
) {
  // Schema fields are enumerable own properties. Every cursor of this kind shares their accessors.
  const slots: string[] = [];
  const owner = JSON.stringify([Cursor, keys, strides, columns, prefix]);
  const accessors = keys.map((key, k) => {
    const data = columns[k].growing
      ? `this.${prefix}page[${JSON.stringify(key)}]`
      : `this.${prefix}${k}`;
    let get = `return ${data}[this.${prefix}o];`;
    let set =
      kind === 'write'
        ? `var p = ${data}, o = this.${prefix}o; ${trackedWrite('p[o]', 'v', `this.${prefix}changed = true;`, columns[k].narrows)}`
        : `${data}[this.${prefix}o] = v;`;
    if (strides[k] === 0) {
      if (!columns[k].growing) slots.push(hidden(`${prefix}${k}`, 'null'));
    } else {
      const Tuple = ensureTupleClass(
        bound,
        kind === 'write' ? owner : columns[k].array,
        strides[k],
        `this.${prefix}a`,
        `this.${prefix}b`,
        prefix,
        kind,
        columns[k].narrows,
        `this.${prefix}c.${prefix}changed = true;`
      );
      slots.push(hidden(`${prefix}t${k}`, `new ${Tuple}(this, null)`));
      get = `return this.${prefix}t${k};`;
      set = '';
    }
    return fieldAccessors(key, get, kind === 'read' ? '' : set);
  });

  if (columns.some((column, k) => column.growing && strides[k] === 0))
    slots.unshift(hidden(`${prefix}page`, 'null'));
  // Keep per-row writes clear of the offsets V8 uses for array length and typed array buffers.
  // A fixed cursor keeps its offset and change flag clear of the row cursor's writes too.
  const offset = fixed ? 5 : 3;
  while (slots.length < offset) slots.push(hidden(`${prefix}pad${slots.length}`, '0'));
  slots.splice(offset, 0, hidden(`${prefix}o`, '0'), hidden(`${prefix}changed`, 'false'));
  // The accessors are kept in an object with a constructor of its own. A literal with the schema's
  // keys would share its shape with an app's own objects that have the same keys.
  return `function ${Cursor}FieldSet() { ${accessors.join(' ')} }
    var ${Cursor}Fields = new ${Cursor}FieldSet();
    function ${Cursor}() {
      ${slots.join(' ')}
      Object.defineProperties(this, ${Cursor}Fields);
    }`;
}
