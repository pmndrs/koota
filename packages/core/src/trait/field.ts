import { readArchetypeId, readRow } from '../archetype/row-pages';
import { sharedRows, sharedSpace } from '../archetype/space';
import { $internal, $read, $stable } from '../internal';
import { getStride } from '../storage/schema';
import type { WorldContext } from '../world/types';
import type { Trait, TraitField, TraitInstance } from './types';

let fieldId = 0;

/** One shared getter keeps the trait shape independent of the schema's field names. */
export function getTraitFields(this: Trait) {
  return (this[$internal].fields ??= createTraitFields(this));
}

function createTraitFields(trait: Trait) {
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
  const column = (instance.store as Record<string, ArrayLike<unknown>[]>)[field.key][page];
  const stride = field.stride;
  if (stride === 0) return column[offset];
  const out = tuple ?? new Array(stride);
  for (let i = 0; i < stride; i++) out[i] = column[offset * stride + i];
  return out;
}

/**
 * Entity methods share these pages across worlds. A field can be selected before registration.
 * Storage moves keep both column arrays. Only their pages change as worlds come and go.
 */
function createFieldReader(trait: Trait, key: string) {
  const context = trait[$internal];
  const mask = context.sharedMask;
  let tables: ArrayLike<unknown>[] | undefined;
  let sparse: ArrayLike<unknown>[] | undefined;
  return (eid: number) => {
    if (context.storage === 'table') {
      const page = readArchetypeId(sharedRows, eid);
      if (page === 0) return;
      tables ??= (
        sharedSpace.tables.get(context.id)?.store as Record<string, ArrayLike<unknown>[]> | undefined
      )?.[key];
      return tables?.[page]?.[readRow(sharedRows, eid)];
    }
    const page = eid >>> 10,
      offset = eid & 1023;
    if ((mask.table[page][offset << 2] & mask.bit) === 0) return;
    sparse ??= (context.sharedStore as Record<string, ArrayLike<unknown>[]>)[key];
    return sparse[page][offset];
  };
}
