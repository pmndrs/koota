import { $internal } from '../internal';
import type { Relation } from '../relation/types';
import { createRecordFunction } from '../storage/accessors';
import type { RequiredField } from '../storage/types';
import { resolveTrait } from './trait';
import type { ExtractSchema, Trait, TraitRecord } from './types';

/**
 * Creates a record of the schema defaults, such as a scratch record for get to fill. Each call
 * builds a fresh record with its own tuples. A relation gives a record of its store and a tag has
 * none. A required value has no default, so it has no record.
 */
export function record<T extends Trait | Relation<Trait>>(
  trait: T & (ExtractSchema<T> extends RequiredField ? never : unknown)
): TraitRecord<ExtractSchema<T>> {
  const resolved = resolveTrait(trait);
  const ctx = resolved[$internal];
  // Most traits never build a record, so the builder compiles on first use.
  return (ctx.createRecord ??= createRecordFunction[ctx.type](resolved.schema))() as TraitRecord<
    ExtractSchema<T>
  >;
}
