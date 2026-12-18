import { readArchetypeId, readRow } from '../archetype/row-pages';
import { sharedRows, sharedSpace } from '../archetype/space';
import { sharedPageOwners } from '../entity/page-allocator';
import { $internal, $read, $stable } from '../internal';
import { getStride } from '../storage/schema';
import { fieldPages } from '../storage/stores';
import type { Column } from '../storage/types';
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
  const stride = getStride(trait.schema, key);
  return Object.freeze({
    type: 'field',
    trait,
    key,
    stride,
    id: fieldId++,
    [$stable]: true,
    [$internal]: {
      readModifier: undefined,
      globalReadModifier: undefined,
      globalModifier: undefined,
      valueModifiers: undefined,
    },
    [$read]: stride === 0 ? createFieldReader(trait, key) : undefined,
  } as const);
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
  const rows = ctx.archetypes.rows;
  const page = instance.splits ? readArchetypeId(rows, eid) : eid >>> 10;
  const offset = instance.splits ? readRow(rows, eid) : eid & 1023;
  const column = fieldPages(instance.store, field.key)[page];
  const stride = field.stride;
  if (stride === 0) return column[offset];
  const out = tuple ?? new Array(stride);
  for (let i = 0; i < stride; i++) out[i] = column[offset * stride + i];
  return out;
}

/**
 * Entity methods share these pages across worlds. A field can be selected before registration, so
 * both column lists start empty and are found by the first read that misses. Storage moves keep
 * both lists. Only their pages change as worlds come and go.
 */
function createFieldReader(trait: Trait, key: string) {
  const context = trait[$internal];
  const mask = context.sharedMask;
  const columns: FieldColumns = { tables: [], sparse: [] };
  return (eid: number) => {
    if (context.storage === 'table') {
      const rows = sharedRows[eid >>> 10],
        slot = (eid << 22) >>> 21,
        id = rows[slot];
      const column = columns.tables[id];
      if (id === 0 || column === undefined) {
        return findTableColumn(columns, context, key, id)?.[rows[slot + 1]];
      }
      return column[rows[slot + 1]];
    }
    const page = eid >>> 10,
      offset = eid & 1023;
    if ((mask.table[page][offset << 2] & mask.bit) === 0) return;
    return (columns.sparse[page] ?? findSparseColumn(columns, context, key, page))[offset];
  };
}

type FieldColumns = { tables: Column[]; sparse: Column[] };

/** A table read that missed. The trait has no table until a world with entity methods uses it. */
function findTableColumn(
  columns: FieldColumns,
  context: Trait[typeof $internal],
  key: string,
  id: number
) {
  // An entity that is not placed or an archetype without the trait has no column to find.
  if (id === 0 || columns.tables.length !== 0) return;
  const store = sharedSpace.tables.get(context.id)?.store;
  if (store !== undefined) return (columns.tables = fieldPages(store, key))[id];
}

/** A read by entity id that missed. A trait with no shared store is read from the page's world. */
function findSparseColumn(
  columns: FieldColumns,
  context: Trait[typeof $internal],
  key: string,
  page: number
) {
  const shared = context.sharedStore;
  // A machine state keeps a store per world, which the owner of the entity's page holds.
  if (shared === undefined) {
    return fieldPages(sharedPageOwners[page]!.traitInstances[context.id]!.store, key)[page];
  }
  return (columns.sparse = fieldPages(shared, key))[page];
}
