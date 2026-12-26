import { assertsEnabled, warningsEnabled } from '../build-flags';
import { decodeScalar, fieldDefault, NumericField } from './numeric';
import type { Trait } from '../trait/types';
import type { RequiredField, Schema } from './types';

/**
 * Stands in for the default of every required field. Add falls back to it only when no value
 * was given, which assertions reject.
 */
function missing(): undefined {
  if (assertsEnabled) {
    throw new Error('Koota: [REQUIRED_VALUE] A required trait or relation value was not given.');
  }
}
missing.required = true as const;

/**
 * Declare a field, or a whole trait value, that has no default and must be given on add.
 * The type argument is the type of the value.
 */
export function required<T>(): RequiredField<T> {
  return missing as RequiredField<T>;
}

export function isRequired(field: unknown): boolean {
  return field === missing;
}

/** A tuple field stores `stride` interleaved values per entity. Scalar fields have stride 0. */
export function getStride(schema: Schema, key: string): number {
  const field = fieldDefault((schema as Record<string, unknown>)[key]);
  return Array.isArray(field) ? field.length : 0;
}

/**
 * Answers the Vite plugin's output, which has shown that a walk only reads a record as long as
 * some of its fields hold what the code takes them for. A value is read as a copy and a tuple
 * through a cursor whose reads are copies. A field that a factory fills, that is given on add or
 * that starts as null holds an object, and a read hands that object out as it is. The first
 * names are read as tuples or as values and the rest as values alone. It is no public API.
 */
export function readsCopies(trait: Trait, tuples: string[], values: string[]): boolean {
  const schema = trait.schema as Schema;
  if (typeof schema === 'function') return false;
  const fields = schema as Record<string, unknown>;
  for (const key of tuples) {
    const field = fields[key];
    if (field == null || typeof field === 'function') return false;
  }
  for (const key of values) {
    const field = fieldDefault(fields[key]);
    if (field == null || typeof field === 'function' || typeof field === 'object') return false;
  }
  return true;
}

/**
 * Answers the Vite plugin's output, which reads a field straight from its column: the length of a
 * tuple, zero for a value the column holds as it is, and -1 for anything else. It is no public API.
 */
export function columnLength(trait: Trait, key: string): number {
  const schema = trait.schema as Schema;
  if (typeof schema === 'function') return -1;
  const field = fieldDefault((schema as Record<string, unknown>)[key]);
  if (Array.isArray(field)) return field.length;
  return isTupleElement(field) ? 0 : -1;
}

export function isTupleElement(value: unknown) {
  return (
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  );
}

export function resolveSchema<S extends Schema>(schema: S, relation: boolean): S {
  if (typeof schema === 'function') return schema;
  // A declaration supplies constants. Reading getters or tuple elements while writing a row
  // would let user code see the row before the rest of the entity is ready.
  const declared: Record<string, unknown> = { ...schema };
  let fields = declared;
  for (const key in declared) {
    let value = declared[key];
    if (typeof value === 'number') {
      const field = decodeScalar(value);
      if (!field) continue;
      // A caller can reuse the literal. Keep descriptors off its numeric object shape.
      if (fields === declared) fields = Object.assign(Object.create(null), declared);
      fields[key] = field;
      value = field;
    }
    if (value instanceof NumericField) {
      if (relation)
        throw new Error('Koota: A relation stores pair records and has no typed columns.');
      continue;
    }
    if (Array.isArray(value)) {
      const tuple = Array.from(value);
      fields[key] = tuple;
      let isTuple = tuple.length > 0;
      let isNumeric = true;
      for (let i = 0; i < tuple.length; i++) {
        const element = tuple[i];
        if (!isTupleElement(element)) isTuple = false;
        if (typeof element !== 'number') isNumeric = false;
      }
      if (!isTuple) {
        throw new Error(
          `Koota: ${key} is not a valid tuple. Use a nonempty tuple of numbers, bigints, strings or booleans. Use a factory for other arrays.`
        );
      }
      if (warningsEnabled && !isNumeric) {
        console.warn(
          `Koota: ${key} is a tuple that mixes numbers with other values. Its pages store values generically, so every number written to them allocates. Move the other values to their own field to keep the tuple fast.`
        );
      }
    } else if (value !== null && typeof value === 'object') {
      throw new Error(`Koota: ${key} is an object, which is not supported in traits.`);
    }
  }
  return fields as S;
}
