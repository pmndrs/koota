import { compileFunction } from '../compile-function';
import { createSlotPage, setPage } from '../entity/page-table';
import {
  createInitializerReads,
  readValue,
  storesDirectly,
  tupleLengthCheck,
} from '../storage/accessors';
import { getStride, isRequired } from '../storage/schema';
import type { AoSFactory, Schema, StoreType } from '../storage/types';
import type { PairRecordAccessors } from './types';

/**
 * Compiles the accessors of a relation's pair records from its store schema, as a trait does with
 * its own. An exclusive relation keeps one record per source and any other a list of them in the
 * order of its targets. A relation without a store has no records.
 */
export function createPairRecordAccessors(
  schema: Schema,
  type: StoreType,
  exclusive: boolean
): PairRecordAccessors | undefined {
  if (type === 'tag') return undefined;
  if (typeof schema === 'function') return createObjectAccessors(schema as AoSFactory, exclusive);
  return createFieldAccessors(schema, exclusive);
}

/** Every field has pages of its own, and each pair holds an array of its own for every tuple. */
function createFieldAccessors(schema: Schema, exclusive: boolean): PairRecordAccessors {
  const locate = 'var p = eid >>> 10, o = eid & 1023;';
  const fields = Object.keys(schema).map((key, k) => {
    const name = JSON.stringify(key);
    const pages = `store[${name}]`;
    const elements = Array.from({ length: getStride(schema, key) }, (_, c) => c);
    return {
      name,
      pages,
      local: `v${k}`,
      made: readValue(schema, key, k),
      held: exclusive ? `${pages}[p][o]` : `${pages}[p][o][index]`,
      elements,
      check: tupleLengthCheck('from', elements.length, key),
    };
  });
  type Field = (typeof fields)[number];
  const each = (source: (field: Field) => string) => fields.map(source).join('\n');
  const copy = ({ elements }: Field, to: string, from: string) =>
    elements.map((c) => `${to}[${c}] = ${from}[${c}];`).join(' ');

  // Every value is read before the first is written, so a default that throws changes nothing.
  // A list made with its first value has room for just that one, and an empty list grows to 17.
  const reads = createInitializerReads(schema, Object.keys(schema));
  const writes = each(({ pages, made }) =>
    exclusive
      ? `(${pages}[p] ?? setPage(${pages}, p, createSlotPage()))[o] = ${made};`
      : `slot = ${pages}[p] ?? setPage(${pages}, p, createSlotPage()); if (slot[o] === undefined) slot[o] = [${made}]; else slot[o][index] = ${made};`
  );
  const held = each(({ local, held }) => `var ${local} = ${held};`);

  const clear = compileFunction(
    'store',
    'eid',
    `${locate} var slot; ${each(({ pages }) =>
      exclusive
        ? `slot = ${pages}[p]; if (slot !== undefined) slot[o] = undefined;`
        : `slot = ${pages}[p]?.[o]; if (slot !== undefined) while (slot.length !== 0) slot.pop();`
    )}`
  );

  return {
    direct: storesDirectly(schema, 'soa'),
    init: compileFunction(
      'schema',
      'setPage',
      'createSlotPage',
      `return function (store, eid, index, value) { ${reads}\n${locate} var slot; ${writes} };`
    )(schema, setPage, createSlotPage),
    set: compileFunction(
      'store',
      'eid',
      'index',
      'value',
      `${locate} var to, from; ${each((field) =>
        field.elements.length === 0
          ? `if (${field.name} in value) ${field.held} = value[${field.name}];`
          : `if (${field.name} in value) { to = ${field.held}; from = value[${field.name}]; ${field.check} ${copy(field, 'to', 'from')} }`
      )}`
    ),
    get: compileFunction(
      'store',
      'eid',
      'index',
      `${locate} ${held} return { ${fields
        .map(({ name, local, elements }) =>
          elements.length === 0
            ? `${name}: ${local}`
            : `${name}: [${elements.map((c) => `${local}[${c}]`).join(', ')}]`
        )
        .join(', ')} };`
    ),
    getInto: compileFunction(
      'store',
      'eid',
      'index',
      'out',
      `${locate} var to; ${held} ${each((field) =>
        field.elements.length === 0
          ? `out[${field.name}] = ${field.local};`
          : `to = out[${field.name}]; ${copy(field, 'to', field.local)}`
      )} return out;`
    ),
    // The last record moves into the gap, as its target does.
    remove: exclusive
      ? clear
      : compileFunction(
          'store',
          'eid',
          'index',
          'last',
          `${locate} var list; ${each(
            ({ pages }) =>
              `list = ${pages}[p][o]; if (index !== last) list[index] = list[last]; list.pop();`
          )}`
        ),
    clear,
  } as PairRecordAccessors;
}

/** A store factory makes the record of each pair, which is kept whole and handed out as it is. */
function createObjectAccessors(schema: AoSFactory, exclusive: boolean): PairRecordAccessors {
  // Required objects retain their identity. A factory owns the object it returns.
  const create = (value: object | undefined) => {
    if (isRequired(schema)) return value;
    const record = schema();
    if (value !== undefined) Object.assign(record as object, value);
    return record;
  };
  const write = (store: any[], eid: number, index: number, record: unknown) => {
    const page = store[eid >>> 10] ?? setPage(store, eid >>> 10, createSlotPage());
    if (exclusive) page[eid & 1023] = record;
    else if (page[eid & 1023] === undefined) page[eid & 1023] = [record];
    else page[eid & 1023][index] = record;
  };
  const get = (store: any[], eid: number, index: number) => {
    const slot = store[eid >>> 10][eid & 1023];
    return exclusive ? slot : slot[index];
  };
  const clear = (store: any[], eid: number) => {
    const page = store[eid >>> 10];
    if (page === undefined) return;
    if (exclusive) page[eid & 1023] = undefined;
    else {
      const list = page[eid & 1023];
      if (list !== undefined) while (list.length !== 0) list.pop();
    }
  };

  return {
    direct: false,
    init: (store, eid, index, value) => write(store, eid, index, create(value)),
    set: write,
    get,
    getInto: get,
    remove: exclusive
      ? clear
      : (store, eid, index, last) => {
          const list = store[eid >>> 10][eid & 1023];
          if (index !== last) list[index] = list[last];
          list.pop();
        },
    clear,
  };
}
