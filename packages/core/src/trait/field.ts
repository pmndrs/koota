import { sharedRows } from '../archetype/space';
import { sharedPageOwners } from '../entity/page-allocator';
import { $held, $internal, $movedRead, $movedSparse, $read, $stable } from '../internal';
import { noop } from '../storage/accessors';
import { getStride } from '../storage/schema';
import { fieldPages } from '../storage/stores';
import type { EntityAccess, FieldColumns } from '../storage/types';
import type { WorldContext } from '../world/types';
import type { Trait, TraitField, TraitInstance } from './types';

let fieldId = 0;

/**
 * The field references of a trait, made with it. The trait holds the result in a property that is
 * written once, so V8 reads a field through a constant trait as a constant. Only a schema of
 * fields has any.
 */
export function createTraitFields(trait: Trait) {
  const fields: Record<string, TraitField> = {};
  if (trait[$internal].type === 'soa') {
    for (const key of Object.keys(trait.schema)) {
      Object.defineProperty(fields, key, { value: createField(trait, key), enumerable: true });
    }
  }
  return Object.freeze(fields);
}

function createField(trait: Trait, key: string): TraitField {
  return Object.freeze(new Field(trait, key)) as unknown as TraitField;
}

/**
 * A field reference. Its readers by entity are laid out as a trait's are, so entity.get picks
 * one the same way: the first reads the tables and the second reads by entity id. A tuple's
 * readers copy it into a new array, or into the one they are given.
 */
class Field {
  // Declared only. An emitted class field is written twice, and V8 folds a field written once.
  declare type: 'field';
  declare trait: Trait;
  declare key: string;
  declare stride: number;
  declare id: number;
  declare index: number;
  declare [$stable]: true;
  declare [$internal]: TraitField[typeof $internal];
  declare [$read]: (eid: number, out?: unknown[]) => unknown;
  declare [$movedRead]: (eid: number, out?: unknown[]) => unknown;

  constructor(trait: Trait, key: string) {
    const context = trait[$internal];
    this.type = 'field';
    this.trait = trait;
    this.key = key;
    this.stride = getStride(trait.schema, key);
    this.id = fieldId++;
    this.index = Object.keys(trait.schema).indexOf(key);
    this[$stable] = true;
    this[$internal] = {
      readModifier: undefined,
      globalReadModifier: undefined,
      globalModifier: undefined,
      valueModifiers: undefined,
    };
    const stride = this.stride;
    // Each list starts as it will be once filled, an array of columns and gaps, so a reader sees
    // one kind of array.
    const columns: FieldColumns = { key, trait: trait.id, tables: [undefined], sparse: [undefined] };
    context.fieldColumns.push(columns);
    this[$read] =
      stride === 0
        ? bindTableReader(sharedRows, columns)
        : compileTupleReader(stride, 'table')(sharedRows, columns, noop);
    this[$movedRead] =
      stride === 0
        ? bindEntityReader(context.sharedMask, columns)
        : compileTupleReader(stride, 'entity')(context.sharedMask, columns, noop, findSparsePages);
  }

  /**
   * Whether the second reader serves, which is unless the trait is in the tables now. It is asked
   * of the trait's own access, as entity.has asks it, so V8 folds the answer through a constant
   * trait and a read from the tables carries no test.
   */
  get [$movedSparse]() {
    const access = this.trait as EntityAccess;
    return access[$held] === undefined || access[$movedSparse] === true;
  }
}

export /* @inline @pure */ function isTraitField(input: unknown): input is TraitField {
  return typeof input === 'object' && (input as TraitField | null)?.type === 'field';
}

/** Read a known member from the current store. A predicate can reuse its own tuple buffer. */
export function readField(
  ctx: WorldContext,
  instance: TraitInstance,
  field: TraitField,
  eid: number,
  tuple?: unknown[]
) {
  let page = eid >>> 10,
    offset = eid & 1023;
  if (instance.splits) {
    const row = ctx.archetypes.rows[page];
    page = row[offset << 1];
    offset = row[(offset << 1) + 1];
  }
  const column = (instance.fieldPages ?? listFieldPages(instance))[field.index][page];
  const stride = field.stride;
  if (stride === 0) return column[offset];
  const out = tuple ?? new Array(stride);
  for (let i = 0; i < stride; i++) out[i] = column[offset * stride + i];
  return out;
}

/**
 * The pages of each field of an instance's store, in the order of the schema. The instance keeps
 * the list from its first field read until its store changes, and a field finds its own pages
 * there by position.
 */
function listFieldPages(instance: TraitInstance) {
  const store = instance.store;
  return (instance.fieldPages = Object.keys(instance.trait.schema).map((key) =>
    fieldPages(store, key)
  ));
}

/**
 * The reader of one value from the tables. An entity that is not placed, or whose table lacks the
 * trait, has no column. Everything a reader closes over is a parameter, which is read without a
 * check.
 */
function bindTableReader(rows: Uint32Array[], columns: FieldColumns) {
  return (eid: number) => {
    const row = rows[eid >>> 10],
      slot = (eid << 22) >>> 21,
      id = row[slot];
    const column = columns.tables[id];
    if (id === 0 || column === undefined) return;
    return column[row[slot + 1]];
  };
}

/** The reader of one value by entity id, for an entity the trait's mask says holds it. */
function bindEntityReader(mask: Trait[typeof $internal]['sharedMask'], columns: FieldColumns) {
  return (eid: number) => {
    const page = eid >>> 10,
      offset = eid & 1023;
    if ((mask.table[page][offset << 2] & mask.bit) === 0) return;
    const column = columns.sparse[page] ?? findSparsePages(columns, eid)[page];
    return column[offset];
  };
}

type TupleReader = (eid: number, out?: unknown[]) => unknown;
type TupleReaderFactory = (
  source: unknown,
  columns: FieldColumns,
  miss: () => void,
  find?: typeof findSparsePages
) => TupleReader;

// One factory per tuple length and kind of storage, shared by every field of that length.
const tupleReaders = new Map<string, TupleReaderFactory>();

/**
 * The reader of a tuple field. It finds the column as the reader of one value does, from the rows
 * of the tables or from the trait's mask by entity id, and copies the tuple element by element
 * into out or into a new array. An entity with no tuple to read leaves through a call that has
 * never run, which V8 takes as a path that is not there, so the new array of a read that only
 * looks at its elements is never made.
 */
function compileTupleReader(stride: number, storage: 'table' | 'entity'): TupleReaderFactory {
  const name = storage + stride;
  let factory = tupleReaders.get(name);
  if (factory === undefined) {
    const elements = Array.from({ length: stride }, (_, i) => i);
    const locate =
      storage === 'table'
        ? `var row = source[eid >>> 10], slot = (eid << 22) >>> 21, id = row[slot];
          var column = columns.tables[id];
          if (id === 0 || column === undefined) return miss();
          var b = row[slot + 1] * ${stride};`
        : `var page = eid >>> 10, offset = eid & 1023;
          if ((source.table[page][offset << 2] & source.bit) === 0) return miss();
          var column = columns.sparse[page] ?? find(columns, eid)[page];
          var b = offset * ${stride};`;
    factory = new Function(
      'source',
      'columns',
      'miss',
      'find',
      `return function (eid, out) {
          ${locate}
          if (out === undefined) return [${elements.map((i) => `column[b + ${i}]`).join(', ')}];
          ${elements.map((i) => `out[${i}] = column[b + ${i}];`).join(' ')}
          return out;
        };`
    ) as TupleReaderFactory;
    tupleReaders.set(name, factory);
  }
  return factory;
}

/**
 * The pages of a read by entity id that found no column. Only a machine state has none, since it
 * keeps a store per world, which the owner of the entity's page holds.
 */
function findSparsePages(columns: FieldColumns, eid: number) {
  const store = sharedPageOwners[eid >>> 10]!.traitInstances[columns.trait]!.store;
  return fieldPages(store, columns.key);
}
