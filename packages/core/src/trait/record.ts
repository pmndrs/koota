import { assertsEnabled } from '../build-flags';
import { assertEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { getRelationPairRecord, setRelationPairRecord } from '../relation/pairs';
import type { Relation, RelationPair } from '../relation/types';
import { createRecordFunction } from '../storage/accessors';
import type { RequiredField } from '../storage/types';
import type { WorldContext } from '../world/types';
import { isTraitField, readField } from './field';
import { notifyChanged, notifyChangeSubscribers } from './hooks';
import { assertTraitMembership, createTraitMembershipError, holdsTrait } from './membership';
import { getTraitInstance } from './registry';
import { resolveTrait } from './trait';
import type { ExtractSchema, Trait, TraitField, TraitInstance, TraitRecord } from './types';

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

/** Validates entity liveness and trait membership before a plain trait write. */
export function assertSetTrait(ctx: WorldContext, entity: Entity, trait: Trait) {
  assertEntityAllocated(ctx, entity);
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined || !holdsTrait(ctx, getEntityId(entity), data)) {
    throw createTraitMembershipError(entity, trait, true);
  }
}

export /* @inline */ function setTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair,
  value: any,
  triggerChanged?: boolean
) {
  if (typeof trait !== 'function') {
    return setRelationPairRecord(ctx, entity, trait, value, triggerChanged);
  }
  return setTraitRecord(ctx, entity, trait, value, triggerChanged);
}

export /* @inline */ function getTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | TraitField,
  out?: Record<string, unknown>
) {
  if (typeof trait !== 'function') {
    return isTraitField(trait)
      ? getFieldValue(ctx, entity, trait, out as unknown[] | undefined)
      : getRelationPairRecord(ctx, entity, trait, out);
  }
  return getTraitRecord(ctx, entity, trait, out);
}

/**
 * Reads one field of an entity through its world. It is a call of its own, so a caller that
 * reads whole traits does not carry the read of a field.
 */
export function getFieldValue(ctx: WorldContext, entity: Entity, field: TraitField, out?: unknown[]) {
  if (assertsEnabled) assertEntityAllocated(ctx, entity);
  const instance = getTraitInstance(ctx.traitInstances, field.trait);
  const eid = getEntityId(entity);
  if (instance === undefined || !holdsTrait(ctx, eid, instance)) return undefined;
  return readField(ctx, instance, field, eid, out);
}

export /* @inline */ function getTraitRecord(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  out: Record<string, unknown> | undefined
) {
  /* @cold */ if (assertsEnabled) assertEntityAllocated(ctx, entity);
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined) return undefined;
  const eid = getEntityId(entity);
  // A table trait's accessor finds the row and answers undefined when the entity lacks the trait.
  if (!data.splits && !(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) {
    return undefined;
  }
  const traitCtx = trait[$internal];
  return out === undefined
    ? traitCtx.get(ctx, eid, data.store)
    : traitCtx.getInto(ctx, eid, data.store, out);
}

export /* @inline */ function setTraitRecord(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  value: any,
  triggerChanged?: boolean
) {
  /* @cold */ if (assertsEnabled) assertSetTrait(ctx, entity, trait);
  const data = getTraitInstance(ctx.traitInstances, trait)!;
  const eid = getEntityId(entity);
  if (typeof value === 'function') {
    value = resolveSetTraitCallback(ctx, entity, trait, value, data, eid);
  }
  trait[$internal].set(ctx, eid, data.store, value);
  data.version++;
  if (triggerChanged !== false && data.watched) {
    notifyChangeSubscribers(ctx, entity, data, undefined);
  }
}

/**
 * The callback holds no defer scope, so a structural change it makes applies before the write.
 * Assertions validate the entity and its membership again. Keep callback work separate so
 * ordinary value writes can inline.
 */
export function resolveSetTraitCallback(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  callback: (previous: any) => any,
  data: TraitInstance,
  index: number
) {
  const value = callback(trait[$internal].get(ctx, index, data.store));
  if (assertsEnabled) {
    assertEntityAllocated(ctx, entity);
    // Trait removal retains the instance, so membership is read again.
    if (!holdsTrait(ctx, index, data)) {
      throw new Error(
        `Koota: [TRAIT_PRESENT] The trait was removed during its set callback. Wrap the set in world.defer to apply the removal after the write. Entity ${entity}, trait ${trait.id}.`
      );
    }
  }
  return value;
}

/** Publishes a change to a trait whose value was written in place, outside set. */
export function setTraitChanged(ctx: WorldContext, entity: Entity, trait: Trait) {
  if (assertsEnabled) {
    assertEntityAllocated(ctx, entity);
    assertTraitMembership(ctx, entity, trait);
  }
  notifyChanged(ctx, entity, trait);
}
