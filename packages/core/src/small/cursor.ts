// @ts-nocheck
import { assertsEnabled } from '../build-flags';
import { unroll } from './trait';

/**
 * A cursor stands for the record of a trait. It reads, writes plainly, writes and raises a flag
 * for the walk, or writes and tells at once. The cursor of a walk is bound to the columns of a
 * page and told each row. One for lookups goes from page to page, so it is told both as numbers.
 */
const slot = (key, value) =>
  `Object.defineProperty(this, '${key}', { value: ${value}, writable: true });`;
const name = JSON.stringify;

/**
 * Stores a value, and runs a statement when the column held something else for it. A typed column
 * is compared again after it has rounded the value.
 */
const store = (then, array, index, value, typed) =>
  then === ''
    ? `${array}[${index}] = ${value};`
    : `{ const a_ = ${array}, i_ = ${index}, b_ = a_[i_]; if (b_ !== ${value}) { a_[i_] = ${value}; ${typed ? 'if (b_ !== a_[i_])' : ''} ${then} } }`;
const then = (kind, owner) =>
  kind === 'plain' ? '' : kind === 'write' ? `${owner}.$d = true;` : `told(${owner});`;

function tupleSource({ stride, typed }, kind, k, lookup) {
  const array = lookup ? `a${k}[this.$c.$i]` : 'this.$a';
  const offset = lookup ? `this.$c.$o * ${stride}` : 'this.$b';
  const at = (i) => `${array}[${offset} + ${i}]`;
  const put = (i, v, does = then(kind, 'this.$c')) =>
    store(does, array, `${offset} + ${i}`, v, typed);
  const copies = (i) => `out[${i}] = ${at(i)};`;
  const check = `if (i >>> 0 !== i || i >= ${stride}) throw new RangeError('Koota: [TUPLE_INDEX] Index ' + i + ' is outside a tuple of ${stride}.');`;
  const members = [
    `get array() { return ${array}; }`,
    `get offset() { return ${offset}; }`,
    `at(i) { ${assertsEnabled ? check : ''} return ${at('i')}; }`,
    `$at(i) { return ${at('i')}; }`,
    `read(out) { if (out === undefined) ${stride > 16 ? `out = new Array(${stride});` : `return [${Array.from({ length: stride }, (_, i) => at(i))}];`} ${unroll(stride, copies)} return out; }`,
  ];
  if (kind !== 'read')
    members.push(
      `set(i, v) { ${assertsEnabled ? check : ''} ${put('i', 'v')} }`,
      `$set(i, v) { ${put('i', 'v')} }`,
      kind === 'tell'
        ? `write(v) { let d = false; ${unroll(stride, (i) => put(i, `v[${i}]`, 'd = true;'))} if (d) told(this.$c); }`
        : `write(v) { ${unroll(stride, (i) => put(i, `v[${i}]`))} }`
    );
  if (stride <= 16)
    for (let i = 0; i < stride; i++)
      members.push(
        `get $${i}() { return ${at(i)}; }`,
        kind === 'read' ? '' : `set $${i}(v) { ${put(i, 'v')} }`
      );
  return `class T${k} { constructor(c) { ${slot('$a', 'null')} ${slot('$c', 'c')} ${slot('$p', '0')} ${slot('$b', '0')} } ${members.join('\n')} }`;
}

/** A fresh class each time, so that one walk's cursors say nothing about those of another. */
let serial = 0;
export function createCursor(def, kind, tell) {
  const { columns } = def;
  const lookup = tell !== undefined;
  const fields = columns.map(({ key, stride, typed }, k) => {
    const array = lookup ? `a${k}[this.$i]` : `this.$${k}`;
    return stride === 0
      ? `this[${name(key)}] = { enumerable: true, get: function () { return ${array}[this.$o]; }${
          kind === 'read'
            ? ''
            : `, set: function (v) { ${store(then(kind, 'this'), array, 'this.$o', 'v', typed)} }`
        } };`
      : `this[${name(key)}] = { enumerable: true, get: function () { return this.$t${k}; } };`;
  });
  // What is written for each row is the fourth and fifth slot of any cursor. V8 keeps the length of
  // an array where an object has its first slot and the length and data of a typed array where it
  // has its sixth to eighth, and a write to one of those has it read them again for every row.
  const slots = columns.map(({ stride }, k) =>
    stride === 0 ? slot(`$${k}`, 'null') : slot(`$t${k}`, `new T${k}(this)`)
  );
  while (slots.length < 3) slots.push(slot(`$p${slots.length}`, '0'));
  slots.splice(3, 0, slot('$o', '0'), lookup ? slot('$i', '0') : slot('$d', 'false'));
  const Cursor = new Function(
    'def',
    'tell',
    `'use strict'; // ${serial++}
    ${lookup ? columns.map((_, k) => `const a${k} = def.columns[${k}].at;`).join(' ') : ''}
    function told(cursor) { tell(cursor.$o, cursor.$i); }
    ${columns.map((column, k) => (column.stride === 0 ? '' : tupleSource(column, kind, k, lookup))).join('\n')}
    function Fields() { ${fields.join('\n')} }
    const fields = new Fields();
    return function Cursor() {
      ${slots.join(' ')}
      Object.defineProperties(this, fields);
    };`
  )(def, tell);
  return new Cursor();
}

/** The source that binds a cursor to a page, and the source that moves it to a row. */
export const bindCursor = (def, cursor, page) =>
  def.columns
    .map(
      ({ key, stride }, k) =>
        `${cursor}.${stride ? `$t${k}.$a` : `$${k}`} = ${page}.columns[${name(key)}];`
    )
    .join(' ');
export const seekCursor = (def, cursor, row) =>
  `${cursor}.$o = ${row}; ${def.columns
    .map(({ stride }, k) => (stride ? `${cursor}.$t${k}.$b = ${row} * ${stride};` : ''))
    .join(' ')}`;
