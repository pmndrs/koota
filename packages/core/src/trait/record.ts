import { assertsEnabled } from '../build-flags';
import { assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { getRelationPairRecord, setRelationPairRecord } from '../relation/pairs';
import type { Relation, RelationPair } from '../relation/types';
import { createRecordFunction } from '../storage/accessors';
import type { RequiredField } from '../storage/types';
import type { WorldContext } from '../world/types';
import { notifyChanged, notifyChangeSubscribers } from './hooks';
import { assertTraitMembership, createTraitMembershipError } from './membership';
import { getTraitInstance } from './registry';
import { resolveTrait } from './trait';
import type { ExtractSchema, Trait, TraitInstance, TraitRecord } from './types';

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
  assertEntityAlive(ctx, entity);
  const data = getTraitInstance(ctx.traitInstances, trait);
  const eid = getEntityId(entity);
  if (data === undefined || !(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) {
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
  trait: Trait | RelationPair,
  out?: Record<string, unknown>
) {
  if (typeof trait !== 'function') {
    return getRelationPairRecord(ctx, entity, trait, out);
  }
  return getTraitRecord(ctx, entity, trait, out);
}

export /* @inline */ function getTraitRecord(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  out: Record<string, unknown> | undefined
) {
  /* @cold */ if (assertsEnabled) assertEntityAlive(ctx, entity);
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined) return undefined;
  const eid = getEntityId(entity);
  if (!(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) return undefined;
  const traitCtx = trait[$internal];
  return out === undefined ? traitCtx.get(eid, data.store) : traitCtx.getInto(eid, data.store, out);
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
  trait[$internal].set(eid, data.store, value);
  data.version++;
  if (triggerChanged !== false && (data.reconcileWrite !== undefined || data.changeHook.count)) {
    notifyChangeSubscribers(ctx, entity, data);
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
  const value = callback(trait[$internal].get(index, data.store));
  if (assertsEnabled) {
    assertEntityAlive(ctx, entity);
    // Trait removal retains the instance, so membership is read from the mask.
    if ((data.masks[index >>> 10][(index & 1023) << 2] & data.bitflag) === 0) {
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
    assertEntityAlive(ctx, entity);
    assertTraitMembership(ctx, entity, trait);
  }
  notifyChanged(ctx, entity, trait);
}
