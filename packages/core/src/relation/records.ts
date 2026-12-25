import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { isRequired } from '../storage/schema';
import type { Schema } from '../storage/types';
import { getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { createRelationTargetError, getTargetIndex, isLiveRelationTarget } from './targets';
import type { Relation, RelationPair } from './types';

/** An exclusive pair owns a slot. A source with many targets reuses its list after it is destroyed. */
export function clearPairRecords(instance: TraitInstance, eid: number) {
  instance.context.relation![$internal].records?.clear(instance.store, eid);
}

export function setPairRecordAt(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  targetIndex: number,
  value: Record<string, unknown>
): void {
  const { trait, records } = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined || records === undefined) return;
  instance.version++;
  records.set(instance.store, getEntityId(entity), targetIndex, value);
}

/**
 * Asserts that params carry every value the store requires by calling the marker of a missing
 * one. Runs before the pair is granted, so a failed add leaves the entity without the pair.
 */
export function assertPairRecordParams(
  schema: Schema,
  params: Record<string, unknown> | undefined
): void {
  // A required store is the marker itself.
  if (typeof schema === 'function') {
    if (params === undefined) schema();
    return;
  }
  const fields = schema as Record<string, unknown>;
  for (const key in fields) {
    if (isRequired(fields[key]) && (params === undefined || !(key in params))) {
      (fields[key] as () => void)();
    }
  }
}

/**
 * Writes a new pair's record from the given params and the store's defaults. A default that throws
 * leaves the records as they were.
 */
export function initPairRecord(
  entity: Entity,
  instance: TraitInstance,
  targetIndex: number,
  params: Record<string, unknown> | undefined
): void {
  const records = instance.context.relation![$internal].records;
  if (records === undefined) return;
  instance.version++;
  records.init(instance.store, getEntityId(entity), targetIndex, params);
}

/**
 * Makes the record of a new entity's pair before the pair exists. Returns false when the target is
 * refused. A failure leaves no record.
 */
export function preparePairRecord(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  { target, params }: RelationPair,
  index: number
): boolean {
  if (!isLiveRelationTarget(ctx, target)) {
    if (assertsEnabled) throw createRelationTargetError(ctx, target);
    return false;
  }
  if (assertsEnabled && instance.context.required) {
    assertPairRecordParams(instance.trait.schema, params);
  }
  initPairRecord(entity, instance, index, params);
  return true;
}

export function setPairRecord(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity,
  value: Record<string, unknown>
): void {
  const targetIndex = getTargetIndex(ctx, relation, entity, target);
  if (targetIndex === -1) return;
  setPairRecordAt(ctx, entity, relation, targetIndex, value);
}

/** A relation without a store is a tag underneath, so its pairs have no record. */
export function getPairRecord(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  target: Entity,
  out?: Record<string, unknown>
): unknown {
  const { trait, records } = relation[$internal];
  if (records === undefined) return undefined;
  const index = getTargetIndex(ctx, relation, entity, target);
  if (index === -1) return undefined;
  const store = getTraitInstance(ctx.traitInstances, trait)!.store;
  const eid = getEntityId(entity);
  return out === undefined ? records.get(store, eid, index) : records.getInto(store, eid, index, out);
}
