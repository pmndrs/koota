import { assertsEnabled, warningsEnabled } from '../build-flags';
import { $trait, fieldDefault, NumericField } from './numeric';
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

export function requireTypedMarker(schema: Schema) {
  if (!($trait in schema) || schema[$trait] !== true) {
    throw new TypeError('Koota: Spread ...typed first in a trait with numeric field descriptors.');
  }
}

export function validateSchema(schema: Schema, relation: boolean) {
  for (const key in schema) {
    const value: unknown = schema[key as keyof Schema];
    if (value instanceof NumericField) {
      if (relation)
        throw new Error('Koota: A relation stores pair records and has no typed columns.');
      requireTypedMarker(schema);
      continue;
    }
    if (Array.isArray(value)) {
      // A tuple needs a fixed stride, so it holds at least one value and only primitives.
      let isTuple = value.length > 0;
      let isNumeric = true;
      for (let i = 0; i < value.length; i++) {
        const element = value[i];
        if ((element !== null && typeof element === 'object') || typeof element === 'function') {
          isTuple = false;
        }
        if (typeof element !== 'number') isNumeric = false;
      }
      if (!isTuple) {
        throw new Error(
          `Koota: ${key} is not a valid tuple. Tuples need at least one value and cannot contain objects, arrays or functions. Use a factory to store other arrays per entity.`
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
}
