import { ENTITY_ID_MASK } from '../entity/handle';
import { NumericField } from './numeric';
import { getStride } from './schema';
import type { CursorCompiler, CursorKind, CursorSet, Schema } from './types';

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

/** Compare the value after the typed array has rounded or wrapped it. */
function trackedWrite(target: string, value: string, changed: string, typed: boolean) {
  if (typed) {
    return `{
      const before = ${target};
      if (before !== ${value}) {
        ${target} = ${value};
        if (before !== ${target}) ${changed} = true;
      }
    }`;
  }
  return `if (${target} !== ${value}) { ${target} = ${value}; ${changed} = true; }`;
}

export function createCursorCompiler(schema: Schema): CursorCompiler {
  const keys = Object.keys(schema);
  const strides = keys.map((key) => getStride(schema, key));
  const typed = keys.map((key) => (schema as Record<string, unknown>)[key] instanceof NumericField);
  // No schema field can shadow an internal slot, including fields that begin with dollars.
  let prefix = '$';
  while (keys.some((key) => key.startsWith(prefix))) prefix += '$';

  let Cursors: (new () => CursorSet) | undefined;
  let Fixed: (new () => object) | undefined;
  let Copy: (new () => object) | undefined;
  let reader: CursorCompiler['createReader'] | undefined;
  let tableReader: CursorCompiler['createTableReader'] | undefined;
  return {
    create() {
      Cursors ??= compileCursorSetClass(keys, strides, typed, prefix);
      return new Cursors();
    },
    createFixed() {
      Fixed ??= new Function(
        `'use strict';
        ${createCursorClassSource('Fixed', keys, strides, typed, prefix, 'write', true)}
        return Fixed;`
      )() as new () => object;
      return new Fixed();
    },
    createCopy() {
      Copy ??= compileCopyClass(keys, strides, prefix);
      return new Copy();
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
        reader = new Function(`'use strict';
          ${createCursorClassSource('Read', keys, strides, typed, prefix, 'read')}
          return function (store, visit) {
            var record = new Read();
            return function read(entities) {
              var length = entities.length;
              if (length === 0) return;
              ${source.init}
              ${compileSparseLoop(source.bind, `${source.seek} visit(record, i);`)}
            };
          };`)() as CursorCompiler['createReader'];
      }
      return reader(store, visit);
    },
    createTableReader(rows, store, visit) {
      if (tableReader === undefined) {
        const source = this.compile('record', 'store', 'tp', 'row');
        const first = JSON.stringify(keys[0]);
        tableReader = new Function(`'use strict';
          ${createCursorClassSource('Read', keys, strides, typed, prefix, 'read')}
          return function (rows, store, visit) {
            var record = new Read();
            var first = store[${first}];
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
          };`)() as CursorCompiler['createTableReader'];
      }
      return tableReader(rows, store, visit);
    },
    compilePool(cursor, store, pool) {
      const stored: string[] = [];
      const locals: string[] = [];
      keys.forEach((key, k) => {
        const pages = `${store}[${JSON.stringify(key)}]`;
        const column = `${pages}[pg]`;
        if (strides[k] === 0) {
          if (typed[k]) stored.push(`${cursor}.${prefix}p = pg; ${cursor}.${prefix}${k} = ${pages};`);
          else stored.push(`${cursor}.${prefix}${k} = ${column};`);
        } else
          locals.push(`var ${cursor}t${k} = ${cursor}.${prefix}t${k}, ${cursor}p${k} = ${column};`);
      });
      if (stored.length === 0) return;
      // A cursor's columns start out null, so the first one says whether its page was ever met.
      const unbound = `${cursor}.${prefix}${strides.indexOf(0)} === null`;
      return `${cursor} = ${pool}[pg]; if (${unbound}) { ${stored.join(' ')} } ${locals.join(' ')}`;
    },
    compile(cursor, store, page = 'pg', offset = 'off') {
      const init: string[] = [];
      const bind: string[] = [];
      const seek: string[] = [];
      const plain: string[] = [];
      const write: string[] = [];
      const changed = `${cursor}.${prefix}changed`;
      if (strides.some((stride) => stride === 0)) seek.push(`${cursor}.${prefix}o = ${offset};`);

      keys.forEach((key, k) => {
        const pages = `${store}[${JSON.stringify(key)}]`;
        const column = `${pages}[${page}]`;
        const stride = strides[k];
        // Spawning inside the callback can replace a typed column before the next access.
        if (stride === 0) {
          if (typed[k])
            bind.push(`${cursor}.${prefix}p = ${page}; ${cursor}.${prefix}${k} = ${pages};`);
          else bind.push(`${cursor}.${prefix}${k} = ${column};`);
          return;
        }
        // Tuple copies keep their identity throughout the walk, including tuple assignments.
        init.push(`var ${cursor}t${k} = ${cursor}.${prefix}t${k};`);
        if (!typed[k]) bind.push(`var ${cursor}p${k} = ${column};`);
        seek.push(`var ${cursor}b${k} = ${offset} * ${stride};`);
        for (let c = 0; c < stride; c++) {
          const data = typed[k] ? column : `${cursor}p${k}`;
          const stored = `${data}[${cursor}b${k}${c ? ` + ${c}` : ''}]`;
          const copy = `${cursor}t${k}[${c}]`;
          seek.push(`${copy} = ${stored};`);
          plain.push(`${stored} = ${copy};`);
          write.push(trackedWrite(stored, copy, changed, typed[k]));
        }
      });

      return {
        init: init.join(' '),
        bind: bind.join(' '),
        seek: seek.join(' '),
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
  typed: boolean[],
  prefix: string
): new () => CursorSet {
  return new Function(
    `'use strict';
    ${createCursorClassSource('Write', keys, strides, typed, prefix, 'write')}
    ${createCursorClassSource('Plain', keys, strides, typed, prefix, 'plain')}
    ${createCursorClassSource('Read', keys, strides, typed, prefix, 'read')}
    function Cursors() { this.write = new Write(); this.plain = new Plain(); this.read = new Read(); }
    return Cursors;`
  )();
}

/**
 * A copy holds one row's values in slots of its own and hands them out through getters, so it is
 * read only like a read cursor. The values sit past the third slot, clear of the slots a walk
 * writes on its row cursors for every entity. V8 would otherwise load a value there again for
 * each one.
 */
function compileCopyClass(keys: string[], strides: number[], prefix: string): new () => object {
  const fields = keys.map(
    (key, k) =>
      `this[${JSON.stringify(key)}] = { get: function () { return this.${prefix}v${k}; }, enumerable: true };`
  );
  const slots = [0, 1, 2].map((pad) => hidden(`${prefix}pad${pad}`, '0'));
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

/** Source that gives the object under construction a slot its field names cannot reach. */
function hidden(slot: string, value: string) {
  return `Object.defineProperty(this, '${slot}', { value: ${value}, writable: true, enumerable: false, configurable: false });`;
}

function createCursorClassSource(
  Cursor: string,
  keys: string[],
  strides: number[],
  typed: boolean[],
  prefix: string,
  kind: CursorKind | 'read',
  fixed = false
) {
  // Schema fields are enumerable own properties. Every cursor of this kind shares their accessors.
  const slots: string[] = [];
  const accessors = keys.map((key, k) => {
    const data = `this.${prefix}${k}${typed[k] ? `[this.${prefix}p]` : ''}`;
    let get = `return ${data}[this.${prefix}o];`;
    let set =
      kind === 'write'
        ? `var p = ${data}; ${trackedWrite(`p[this.${prefix}o]`, 'v', `this.${prefix}changed`, typed[k])}`
        : `${data}[this.${prefix}o] = v;`;
    if (strides[k] === 0) {
      slots.push(hidden(`${prefix}${k}`, 'null'));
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

  if (typed.some((isTyped, k) => isTyped && strides[k] === 0)) slots.push(hidden(`${prefix}p`, '0'));
  // The slots a walk writes for every entity come second and third. A cursor's first slot sits
  // where an array keeps its length, and V8 takes a write there as a write to the length of every
  // array it reads in the loop, which makes it load them all again for each entity.
  // A fixed cursor keeps them past the third slot instead. A walk writes the second and third
  // slot of its row cursors for every entity, and V8 takes that as a write to the same slot of
  // every cursor, so a fixed cursor's offset there would be loaded again for each entity.
  if (fixed) {
    while (slots.length < 3) slots.push(hidden(`${prefix}pad${slots.length}`, '0'));
    slots.push(hidden(`${prefix}o`, '0'), hidden(`${prefix}changed`, 'false'));
  } else slots.splice(1, 0, hidden(`${prefix}o`, '0'), hidden(`${prefix}changed`, 'false'));
  // The accessors are kept in an object with a constructor of its own. A literal with the schema's
  // keys would share its shape with an app's own objects that have the same keys.
  return `function ${Cursor}FieldSet() { ${accessors.join(' ')} }
    var ${Cursor}Fields = new ${Cursor}FieldSet();
    function ${Cursor}() {
      ${slots.join(' ')}
      Object.defineProperties(this, ${Cursor}Fields);
    }`;
}
