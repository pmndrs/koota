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

/** Stores a value and raises the flag when the column holds something else for it. */
const store = (kind, target, value, owner) =>
  kind === 'plain'
    ? `${target} = ${value};`
    : `{ const b = ${target}; ${target} = ${value}; if (b !== ${target}) ${kind === 'write' ? `${owner}.$d = true;` : `told(${owner});`} }`;

function tupleSource({ key, stride }, kind, id, lookup) {
  const array = lookup ? `pages[this.$c.$i][${name(key)}]` : 'this.$a';
  const offset = lookup ? `this.$c.$o * ${stride}` : 'this.$b';
  const at = (i) => `${array}[${offset} + ${i}]`;
  const put = (i, v) => store(kind, at(i), v, 'this.$c');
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
        ? `write(v) { let d = false; ${unroll(stride, (i) => `{ const b = ${at(i)}; ${at(i)} = v[${i}]; if (b !== ${at(i)}) d = true; }`)} if (d) told(this.$c); }`
        : `write(v) { ${unroll(stride, (i) => put(i, `v[${i}]`))} }`
    );
  if (stride <= 16)
    for (let i = 0; i < stride; i++)
      members.push(
        `get $${i}() { return ${at(i)}; }`,
        kind === 'read' ? '' : `set $${i}(v) { ${put(i, 'v')} }`
      );
  return `class ${id} { constructor(c) { ${slot('$a', 'null')} ${slot('$b', '0')} ${slot('$c', 'c')} } ${members.join('\n')} }`;
}

/** A fresh class each time, so that one walk's cursors say nothing about those of another. */
let serial = 0;
export function createCursor(def, kind, tell) {
  const { columns } = def;
  const lookup = tell !== undefined;
  const at = (k) => `${lookup ? `pages[this.$i][${name(columns[k].key)}]` : `this.$${k}`}[this.$o]`;
  const fields = columns.map(({ key, stride }, k) =>
    stride === 0
      ? `this[${name(key)}] = { enumerable: true, get: function () { return ${at(k)}; }${
          kind === 'read' ? '' : `, set: function (v) { ${store(kind, at(k), 'v', 'this')} }`
        } };`
      : `this[${name(key)}] = { enumerable: true, get: function () { return this.$t${k}; } };`
  );
  const Cursor = new Function(
    'def',
    'tell',
    `'use strict'; // ${serial++}
    const { pages } = def;
    function told(cursor) { if (def.watched !== 0) tell(cursor.$o, cursor.$i); }
    ${columns.map((column, k) => (column.stride === 0 ? '' : tupleSource(column, kind, `T${k}`, lookup))).join('\n')}
    function Fields() { ${fields.join('\n')} }
    const fields = new Fields();
    return function Cursor() {
      ${columns.map(({ stride }, k) => (stride === 0 ? slot(`$${k}`, 'null') : slot(`$t${k}`, `new T${k}(this)`))).join(' ')}
      ${slot('$o', '0')} ${slot('$d', 'false')} ${slot('$i', '0')}
      Object.defineProperties(this, fields);
    };`
  )(def, tell);
  return new Cursor();
}

/** The source that binds a cursor to a page, and the source that moves it to a row. */
export const bindCursor = (def, cursor, page) =>
  def.columns
    .map(
      ({ key, stride }, k) => `${cursor}.${stride ? `$t${k}.$a` : `$${k}`} = ${page}[${name(key)}];`
    )
    .join(' ');
export const seekCursor = (def, cursor, row) =>
  `${cursor}.$o = ${row}; ${def.columns
    .map(({ stride }, k) => (stride ? `${cursor}.$t${k}.$b = ${row} * ${stride};` : ''))
    .join(' ')}`;
