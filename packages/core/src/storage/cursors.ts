import { compileRowLookup } from '../archetype/row-pages';
import { ENTITY_ID_MASK } from '../entity/handle';
import { NumericField } from './numeric';
import { getStride } from './schema';
import { $pages, $tuples, createPage } from './stores';
import type { CursorCompiler, CursorKind, CursorSet, NumericColumn, Schema } from './types';

type CursorColumn = { typed: boolean; growing: boolean; narrows: boolean };

/**
 * A lookup has no callback boundary at which to check for changes. An observed lookup
 * uses one array of accessors that follow the cursor and report each changed component.
 */
function watchedTuple(stride: number, read: () => NumericColumn, tell: () => void) {
  const tuple: number[] = [];
  for (let i = 0; i < stride; i++) {
    Object.defineProperty(tuple, i, {
      enumerable: true,
      get: () => read()[i],
      set(value: number) {
        const data = read();
        const before = data[i];
        data[i] = value;
        if (before !== data[i]) tell();
      },
    });
  }
  return tuple;
}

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
      typed: numeric,
      growing: table && numeric && typeof field.value === 'number',
      narrows: numeric && field.array !== Float64Array,
    };
  });
  // No schema field can shadow an internal slot, including fields that begin with dollars.
  let prefix = '$';
  while (keys.some((key) => key.startsWith(prefix))) prefix += '$';

  const direct = strides.findIndex((stride, k) => stride === 0 || columns[k].typed);
  const bindColumn = (cursor: string, k: number, column: string) =>
    `${cursor}.${prefix}${k} = ${strides[k] ? `${column}[$tuples]` : column};`;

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
      Fixed ??= new Function(
        `'use strict';
        ${createCursorClassSource('Fixed', keys, strides, columns, prefix, 'write', true)}
        return Fixed;`
      )() as new () => object;
      return new Fixed();
    },
    createLookup(kind, store, tell) {
      const Lookup = (Lookups[kind] ??= compileLookupClass(keys, strides, columns, prefix, kind));
      const lists = store as Record<string, unknown>;
      return new Lookup(tell, ...keys.map((key) => lists[key]));
    },
    compileLookup(cursor, page, offset) {
      const init: string[] = [];
      const seek = [`${cursor}.${prefix}p = ${page}; ${cursor}.${prefix}o = ${offset};`];
      keys.forEach((_, k) => {
        const stride = strides[k];
        if (stride === 0 || columns[k].typed) return;
        init.push(`var ${cursor}t${k} = ${cursor}.${prefix}t${k};`);
        seek.push(
          `var ${cursor}c${k} = ${cursor}.${prefix}${k}[${page}], ${cursor}b${k} = ${offset} * ${stride};`
        );
        for (let c = 0; c < stride; c++) {
          seek.push(`${cursor}t${k}[${c}] = ${cursor}c${k}[${cursor}b${k}${c ? ` + ${c}` : ''}];`);
        }
      });
      return { init: init.join(' '), seek: seek.join(' '), entity: `${cursor}.${prefix}e` };
    },
    createCopy() {
      Copy ??= compileCopyClass(keys, strides, prefix);
      return new Copy();
    },
    readCopy(ctx, index, store, copy) {
      readCopy ??= new Function(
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
        reader = new Function(
          '$tuples',
          `'use strict';
          ${createCursorClassSource('Read', keys, strides, columns, prefix, 'read')}
          return function (store, visit) {
            var record = new Read();
            return function read(entities) {
              var length = entities.length;
              if (length === 0) return;
              ${source.init}
              ${compileSparseLoop(source.bind, `${source.seek} visit(record, i);`)}
            };
          };`
        )($tuples) as CursorCompiler['createReader'];
      }
      return reader(store, visit);
    },
    createTableReader(rows, store, visit) {
      if (tableReader === undefined) {
        const source = this.compile('record', 'store', 'tp', 'row');
        const first = JSON.stringify(keys[0]);
        tableReader = new Function(
          '$pages',
          'createPage',
          '$tuples',
          `'use strict';
          ${createCursorClassSource('Read', keys, strides, columns, prefix, 'read')}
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
          };`
        )($pages, createPage, $tuples) as CursorCompiler['createTableReader'];
      }
      return tableReader(rows, store, visit);
    },
    compilePool(cursor, store, pool) {
      const stored: string[] = [];
      const locals: string[] = [];
      keys.forEach((key, k) => {
        const column = `${store}[${JSON.stringify(key)}][pg]`;
        if (strides[k] === 0 || columns[k].typed) {
          stored.push(bindColumn(cursor, k, column));
        } else
          locals.push(`var ${cursor}t${k} = ${cursor}.${prefix}t${k}, ${cursor}p${k} = ${column};`);
      });
      if (stored.length === 0) return;
      // A cursor's columns start out null, so the first one says whether its page was ever met.
      const unbound = `${cursor}.${prefix}${direct} === null`;
      return `${cursor} = ${pool}[pg]; if (${unbound}) { ${stored.join(' ')} } ${locals.join(' ')}`;
    },
    compile(cursor, store, page = 'pg', offset = 'off') {
      let hoist = '';
      const init: string[] = [];
      const bind: string[] = [];
      const seek: string[] = [];
      const snapshot: string[] = [];
      const compare: string[] = [];
      const plain: string[] = [];
      const write: string[] = [];
      const changed = `${cursor}.${prefix}changed`;
      if (direct !== -1) seek.push(`${cursor}.${prefix}o = ${offset};`);

      // A growing table shares one page with eachRow. Sparse columns bind directly.
      if (columns.some((column) => column.growing)) {
        hoist = `var ${cursor}pages = ${store}[$pages];`;
        bind.push(`var ${cursor}page = ${cursor}pages[${page}] ??= createPage(${store}, ${page});`);
        bind.push(`${cursor}.${prefix}page = ${cursor}page;`);
      }
      keys.forEach((key, k) => {
        const column = `${store}[${JSON.stringify(key)}][${page}]`;
        const stride = strides[k];
        if (stride === 0 || columns[k].typed) {
          if (!columns[k].growing) bind.push(bindColumn(cursor, k, column));
          if (stride === 0) return;
          // Only observed writes need a before value. Compare what the column actually stored.
          const data = `${cursor}.${prefix}${k}[${offset}]`;
          for (let c = 0; c < stride; c++) {
            const value = `${data}[${c}]`;
            const before = `${cursor}before${k}_${c}`;
            snapshot.push(`var ${before} = ${value};`);
            compare.push(`${before} !== ${value}`);
          }
          return;
        }
        // Ordinary arrays have no range view. Keep one copy on the cursor.
        init.push(`var ${cursor}t${k} = ${cursor}.${prefix}t${k};`);
        const data = `${cursor}p${k}`;
        bind.push(`var ${data} = ${column};`);
        seek.push(`var ${cursor}b${k} = ${offset} * ${stride};`);
        for (let c = 0; c < stride; c++) {
          const stored = `${data}[${cursor}b${k}${c ? ` + ${c}` : ''}]`;
          const copy = `${cursor}t${k}[${c}]`;
          seek.push(`${copy} = ${stored};`);
          plain.push(`${stored} = ${copy};`);
          write.push(trackedWrite(stored, copy, `${changed} = true;`, columns[k].narrows));
        }
      });

      return {
        hoist,
        init: init.join(' '),
        bind: bind.join(' '),
        seek: seek.join(' '),
        snapshot: snapshot.join(' '),
        compare: compare.length ? `if (${compare.join(' || ')}) ${changed} = true;` : '',
        flush: { plain: plain.join(' '), write: write.join(' ') },
        changed,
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
  return new Function(
    `'use strict';
    ${createCursorClassSource('Write', keys, strides, columns, prefix, 'write')}
    ${createCursorClassSource('Plain', keys, strides, columns, prefix, 'plain')}
    ${createCursorClassSource('Read', keys, strides, columns, prefix, 'read')}
    function Cursors() { this.write = new Write(); this.plain = new Plain(); this.read = new Read(); }
    return Cursors;`
  )();
}

/**
 * A copy holds one row's values in slots of its own and hands them out through getters, so it is
 * read only like a read cursor. The values sit past the fifth slot, clear of the slots a walk
 * writes on its row cursors for every entity. V8 would otherwise load a value there again for
 * each one.
 */
function compileCopyClass(keys: string[], strides: number[], prefix: string): new () => object {
  const fields = keys.map(
    (key, k) =>
      `this[${JSON.stringify(key)}] = { get: function () { return this.${prefix}v${k}; }, enumerable: true };`
  );
  const slots = [0, 1, 2, 3, 4].map((pad) => hidden(`${prefix}pad${pad}`, '0'));
  strides.forEach((stride, k) =>
    slots.push(hidden(`${prefix}v${k}`, stride === 0 ? '0' : `[${'0,'.repeat(stride)}]`))
  );
  return new Function(
    `'use strict';
    function CopyFieldSet() { ${fields.join(' ')} }
    var CopyFields = new CopyFieldSet();
    function Copy() {
      ${slots.join(' ')}
      Object.defineProperties(this, CopyFields);
    }
    return Copy;`
  )();
}

/**
 * A lookup cursor is one a read by entity hands out. It stays on its row until the next lookup,
 * with no callback to end after, so every write goes straight to storage.
 *
 * The cursor keeps each field's columns, as the store lists them, and names its row by a place
 * in that list and an offset there: the archetype and the row for a table trait and the page and
 * slot of the entity id for any other. So one class serves both storages, a lookup stores two
 * numbers however many fields the trait has, and a column that grows under the cursor is still
 * found.
 *
 * Typed tuples borrow the column. Plain tuples are copies written by assigning the whole field.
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
  const tell = `this.${prefix}tell(this.${prefix}e);`;
  const slots = keys.map((_, k) => hidden(`${prefix}${k}`, `l${k}`));
  const accessors = keys.map((key, k) => {
    const narrows = columns[k].narrows;
    const column = `this.${prefix}${k}[this.${prefix}p]`;
    const stride = strides[k];
    let get = `return ${column}[this.${prefix}o];`;
    let set =
      kind === 'write'
        ? `var p = ${column}, o = this.${prefix}o; ${trackedWrite('p[o]', 'v', tell, narrows)}`
        : `${column}[this.${prefix}o] = v;`;
    if (stride && columns[k].typed) {
      const view = `${column}[$tuples][this.${prefix}o]`;
      get = `return ${view};`;
      set = `${view}.set(v);`;
      if (kind === 'write') {
        slots.push(hidden(`${prefix}t${k}`, 'null'));
        get = `return this.${prefix}t${k} ??= watchedTuple(${stride}, () => ${view}, () => { ${tell} });`;
        set = `var p = ${view}, d = false; for (var i = 0; i < ${stride}; i++) {
          ${trackedWrite('p[i]', 'v[i]', 'd = true;', narrows)}
        } if (d) ${tell}`;
      }
    } else if (stride !== 0) {
      slots.push(hidden(`${prefix}t${k}`, `[${'0,'.repeat(stride)}]`));
      get = `return this.${prefix}t${k};`;
      const locals = `var t = this.${prefix}t${k}, p = ${column}, b = this.${prefix}o * ${stride}`;
      const elements = Array.from({ length: stride }, (_, c) => c);
      const stored = (c: number) => `p[b${c ? ` + ${c}` : ''}]`;
      if (kind === 'write') {
        set = `${locals}, d = false; ${elements
          .map(
            (c) => `${trackedWrite(stored(c), `v[${c}]`, 'd = true;', false)} t[${c}] = ${stored(c)};`
          )
          .join(' ')} if (d) ${tell}`;
      } else {
        set = `${locals}; ${elements.map((c) => `t[${c}] = ${stored(c)} = v[${c}];`).join(' ')}`;
      }
    }
    // A read cursor has no setter, so a write to one of its fields throws in strict code.
    return `this[${JSON.stringify(key)}] = {
      get: function () { ${get} },${kind === 'read' ? '' : `\n      set: function (v) { ${set} },`}
      enumerable: true,
    };`;
  });
  // What a lookup stores sits past the first three slots, clear of the offsets V8 uses for array
  // length and typed array buffers.
  while (slots.length < 3) slots.push(hidden(`${prefix}pad${slots.length}`, '0'));
  slots.push(hidden(`${prefix}p`, '0'), hidden(`${prefix}o`, '0'));
  if (kind === 'write') slots.push(hidden(`${prefix}e`, '0'), hidden(`${prefix}tell`, 'tell'));
  return new Function(
    '$tuples',
    'watchedTuple',
    `'use strict';
    function LookupFieldSet() { ${accessors.join(' ')} }
    var LookupFields = new LookupFieldSet();
    function Lookup(tell, ${keys.map((_, k) => `l${k}`).join(', ')}) {
      ${slots.join(' ')}
      Object.defineProperties(this, LookupFields);
    }
    return Lookup;`
  )($tuples, watchedTuple);
}

/** Source that gives the object under construction a slot its field names cannot reach. */
function hidden(slot: string, value: string) {
  return `Object.defineProperty(this, '${slot}', { value: ${value}, writable: true, enumerable: false, configurable: false });`;
}

function createCursorClassSource(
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
  const accessors = keys.map((key, k) => {
    const data = columns[k].growing
      ? `this.${prefix}page[${JSON.stringify(key)}]`
      : `this.${prefix}${k}`;
    let get = `return ${data}[this.${prefix}o];`;
    let set =
      kind === 'write'
        ? `var p = ${data}, o = this.${prefix}o; ${trackedWrite('p[o]', 'v', `this.${prefix}changed = true;`, columns[k].narrows)}`
        : `${data}[this.${prefix}o] = v;`;
    if (strides[k] === 0 || columns[k].typed) {
      if (!columns[k].growing) slots.push(hidden(`${prefix}${k}`, 'null'));
      if (strides[k] !== 0) set = `${data}[this.${prefix}o].set(v);`;
    } else {
      // Assigning a tuple copies its elements, so the cursor never holds a caller's array.
      slots.push(hidden(`${prefix}t${k}`, `[${'0,'.repeat(strides[k])}]`));
      get = `return this.${prefix}t${k};`;
      set = `var t = this.${prefix}t${k}; ${Array.from({ length: strides[k] }, (_, c) => `t[${c}] = v[${c}];`).join(' ')}`;
    }
    // A read cursor has no setter, so a write to one of its fields throws in strict code.
    return `this[${JSON.stringify(key)}] = {
      get: function () { ${get} },${kind === 'read' ? '' : `\n      set: function (v) { ${set} },`}
      enumerable: true,
    };`;
  });

  if (columns.some((column) => column.growing)) slots.unshift(hidden(`${prefix}page`, 'null'));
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
