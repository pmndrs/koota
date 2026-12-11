import { assertsEnabled } from '../build-flags';
import { notifyWrite, publishBatch, reconcileWrite } from '../command/batch';
import type { WriteBatch } from '../command/types';
import { assertEntityAlive, createEntityNotAliveError, isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { emit, emitSubscribers, hasSubscribers } from '../hook/hook';
import {
  moveScopedIdentifiers,
  releaseConflictingRootKeys,
  validateScopeMove,
} from '../identifier/scope';
import { $internal } from '../internal';
import {
  reconcileDyingTraitQueries,
  reconcileRelationQueries,
  reconcileTrackingQueries,
  reconcileTraitQueries,
} from '../query/reconciliation';
import { holdQueryUpdate, notifyWrite, settleWrite } from '../trait/add-batch';
import {
  emit,
  emitSubscribers,
  hasSubscribers,
  notifyTraitAdded,
  notifyReplacedTarget,
  notifyPairChanged,
} from '../trait/hooks';
import { revokeTraitMembership } from '../archetype/move';
import {
  clearDyingTraitMembership,
  hasTraitMembership,
  holdTraitMembership,
} from '../trait/membership';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { isDyingTarget, queueOwnedTargets } from './cascade';
import type { RelationView } from './ordered';
import {
  assertPairRecordParams,
  clearPairRecords,
  getPairRecord,
  initPairRecord,
  prepareScopedPair,
  removePairRecordAt,
  setPairRecord,
  setPairRecordAt,
} from './records';
import { createTargetPage } from './target-pages';
import {
  addToRelationSources,
  clearDyingTargets,
  detachRelationTargets,
  getExclusiveTarget,
  getStoredRelationTargets,
  getTargetIndex,
  hasRelationToTarget,
  removeFromRelationSources,
} from './targets';
import type { OrderedRelation, Relation, RelationPair } from './types';

/** Add one pair. Part of a multi-trait add, it takes that batch and leaves its later phases to it. */
export /* @inline */ function addRelationPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair,
  batch: WriteBatch | undefined
) {
  const relation = pair.relation;
  const target = pair.target;

  // A deferred add can reach a target that has since died.
  if (!isLiveRelationTarget(ctx, target)) {
    if (assertsEnabled) throw createRelationTargetError(ctx, target);
    return;
  }
  // A destroy hook can spawn onto the target after its relations were detached.
  if (ctx.destroying !== undefined && isDyingTarget(ctx, target)) return;

  const params = pair.params;
  const relationCtx = relation[$internal];
  const relationTrait = relationCtx.trait;

  // One read of what the entity holds tells whether it has the pair and, for an exclusive
  // relation, which target the new one replaces.
  const eid = getEntityId(entity);
  const known = getTraitInstance(ctx.traitInstances, relationTrait);
  const held = known?.relationTargets?.[eid >>> 10]?.[eid & 1023];
  if (relationCtx.exclusive ? held === target : held !== undefined && held.includes(target)) return;

  if (assertsEnabled) {
    if (relationTrait[$internal].required) assertPairRecordParams(relationTrait.schema, params);
  }

  if (relationCtx.scopedIdentifiers !== undefined) {
    setScopedRelationPair(ctx, entity, relation, target, params, batch);
    return;
  }

  const instance = known ?? ensureTraitInstance(ctx, relationTrait);
  if (relationCtx.exclusive && held !== undefined) /* @cold */ {
    replaceExclusiveTarget(ctx, entity, relation, instance, held as Entity, target, params, batch);
  } else {
    if (relationTrait[$internal].type !== 'tag') {
      initPairRecord(ctx, entity, relation, instance, held?.length ?? 0, params);
    }
    commitRelationPair(ctx, instance, entity, target, relationCtx.exclusive, undefined, batch);
  }
}

/** An exclusive relation trades its target as one move, so queries reconcile both edges together. */
export function replaceExclusiveTarget(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  instance: TraitInstance,
  previous: Entity,
  target: Entity,
  params: Record<string, unknown> | undefined,
  batch: WriteBatch | undefined
) {
  // The old target is told first, while its record can still be read.
  emit(instance.removeHook, entity, previous);
  clearExclusiveTarget(instance, entity, getEntityId(entity), previous);
  if (instance.orderedTraits) {
    syncOrderedViews(ctx, instance.orderedTraits, entity, previous, false, batch);
  }
  instance.version++;
  try {
    initPairRecord(ctx, entity, relation, instance, 0, params);
  } catch (error) {
    // The record factory can throw after the old edge is gone.
    settlePair(ctx, entity, batch, instance, previous, undefined, true);
    throw error;
  }
  commitRelationPair(ctx, instance, entity, target, true, previous, batch);
}

/** A scope edge and all of its identifier mappings change as one observable operation. */
export function setScopedRelationPair(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation,
  target: Entity | undefined,
  params: Record<string, any> | undefined,
  batch: WriteBatch | undefined
): boolean {
  if (ctx.destroying === entity || !isEntityAlive(ctx.entityIndex, entity)) return false;
  const trait = relation[$internal].trait;
  const instance = ensureTraitInstance(ctx, trait);
  const previous = getExclusiveTarget(ctx, relation, entity);
  if (previous === target) return true;
  if (!prepareScopedPair(ctx, relation, entity, target, instance, params)) return false;
  const present = hasTraitMembership(ctx, entity, trait);
  commitScopedRelationTarget(ctx, instance, entity, previous, target);
  moveScopedIdentifiers(ctx, relation, entity, target);
  if (target !== undefined && !present) holdTraitMembership(getEntityId(entity), instance);
  settlePair(ctx, entity, batch, instance, previous, target, present);
  const ordered = instance.orderedTraits;
  if (ordered) {
    if (previous !== undefined) syncOrderedViews(ctx, ordered, entity, previous, false, batch);
    if (target !== undefined) syncOrderedViews(ctx, ordered, entity, target, true, batch);
  }
  // A removal was told by its caller before the edge left.
  if (previous !== undefined && target !== undefined) {
    notifyReplacedTarget(entity, batch, instance, previous);
  }
  if (target !== undefined) notifyTraitAdded(entity, batch, instance, target);
  return true;
}

/**
 * Drop every target as a relation trait leaves an entity. The caller has told the pair
 * subscribers. Part of a removal of several traits, it takes that batch.
 */
export function releaseRelationTargets(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  relation: Relation<Trait>,
  batch: WriteBatch | undefined
) {
  if (relation[$internal].scopedIdentifiers !== undefined) {
    setScopedRelationPair(ctx, entity, relation, undefined, undefined, batch);
    return;
  }
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (!instance) return;
  detachPairs(ctx, entity, instance, relation, batch);
}

/** Tells the pair subscribers of every target the entity holds, before the targets are dropped. */
export function emitPairRemovals(instance: TraitInstance, entity: Entity) {
  const hook = instance.removeHook;
  if (!hasSubscribers(hook)) return;
  // Subscribers run inside a defer scope, so the stored list holds still through the walk.
  const targets = getStoredRelationTargets(instance, entity);
  for (let i = 0; i < targets.length; i++) {
    emitSubscribers(hook, entity, targets[i]);
  }
}

/** Remove one pair, or every pair of the relation for a wildcard. Its three phases run in a row. */
export function removeRelationPair(ctx: WorldContext, entity: Entity, pair: RelationPair) {
  const relation = pair.relation;
  const relationCtx = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, relationCtx.trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  if (!(instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag)) return;
  const target = pair.target;
  if (hasSubscribers(instance.removeHook)) /* @cold */ {
    emitVerifiedPairRemoval(ctx, entity, relation, instance, target);
  }
  if (relationCtx.scopedIdentifiers !== undefined) /* @cold */ {
    removeScopedRelationPair(ctx, entity, pair, undefined);
    return;
  }
  if (target === '*') detachPairs(ctx, entity, instance, relation, undefined);
  else if (typeof target === 'number') {
    detachPair(ctx, entity, instance, relation, target, undefined);
  }
}

/**
 * The notify phase of removing a pair. Tells the subscribers of each pair it names that the
 * entity holds, while the target and record can still be read. A scope edge that cannot leave
 * tells no one.
 */
export function emitPairRemoval(ctx: WorldContext, entity: Entity, pair: RelationPair) {
  const relation = pair.relation;
  const instance = getTraitInstance(ctx.traitInstances, relation[$internal].trait);
  if (instance === undefined || !hasSubscribers(instance.removeHook)) return;
  const eid = getEntityId(entity);
  if (!(instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag)) return;
  emitVerifiedPairRemoval(ctx, entity, relation, instance, pair.target);
}

function emitVerifiedPairRemoval(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<Trait>,
  instance: TraitInstance,
  target: RelationPair['target']
) {
  if (target !== '*') {
    if (typeof target !== 'number' || !hasRelationToTarget(ctx, relation, entity, target)) return;
  }
  if (
    relation[$internal].scopedIdentifiers !== undefined &&
    !validateScopeMove(ctx, relation, entity, undefined)
  ) {
    return;
  }
  if (target === '*') emitPairRemovals(instance, entity);
  else emitSubscribers(instance.removeHook, entity, target);
}

/**
 * The write and reconcile phases of removing a pair. The caller has told the subscribers. Part of
 * a removal of several traits, it takes that batch and leaves the reconcile to it.
 */
export function releaseRelationPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair,
  batch: WriteBatch | undefined
) {
  const relation = pair.relation;
  const relationCtx = relation[$internal];
  const instance = getTraitInstance(ctx.traitInstances, relationCtx.trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  if (!(instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag)) return;
  if (relationCtx.scopedIdentifiers !== undefined) {
    removeScopedRelationPair(ctx, entity, pair, batch);
    return;
  }
  const target = pair.target;
  if (target === '*') detachPairs(ctx, entity, instance, relation, batch);
  else if (typeof target === 'number') detachPair(ctx, entity, instance, relation, target, batch);
}

/** A concrete removal only changes scope when it names the current parent. */
function removeScopedRelationPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair,
  batch: WriteBatch | undefined
) {
  if (pair.target === '*' || getExclusiveTarget(ctx, pair.relation, entity) === pair.target) {
    setScopedRelationPair(ctx, entity, pair.relation, undefined, undefined, batch);
  }
}

export function cleanupRelationTarget(
  ctx: WorldContext,
  relation: Relation<Trait>,
  entity: Entity,
  target: Entity
): void {
  const instance = getTraitInstance(ctx.traitInstances, relation[$internal].trait);
  if (!instance) return;
  emit(instance.removeHook, entity, target);
  if (relation[$internal].scopedIdentifiers !== undefined) /* @cold */ {
    releaseConflictingRootKeys(ctx, relation, entity);
    setScopedRelationPair(ctx, entity, relation, undefined, undefined, undefined);
    return;
  }

  detachPair(ctx, entity, instance, relation, target, undefined);
}

/**
 * The write and reconcile phases of losing one pair. Part of a batch, the reconcile waits until
 * every write of the batch is in place.
 */
function detachPair(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  relation: Relation<Trait>,
  target: Entity,
  batch: WriteBatch | undefined
): void {
  const remaining = removeRelationTarget(instance, relation, entity, target);
  if (remaining !== -1) finishPairRemoval(ctx, entity, instance, target, remaining !== 0, batch);
}

/**
 * The write and reconcile phases of losing every pair of a relation. Each pair is a write of its
 * own, so a removal that has no batch makes one, and the queries are matched once every pair is
 * gone.
 */
function detachPairs(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  relation: Relation<Trait>,
  batch: WriteBatch | undefined
): void {
  const eid = getEntityId(entity);
  const entry = instance.relationTargets?.[eid >>> 10]?.[eid & 1023];
  if (entry === undefined) return;
  if (typeof entry === 'number') {
    detachPair(ctx, entity, instance, relation, entry as Entity, batch);
    return;
  }
  const targets = entry as Entity[];
  if (batch !== undefined || targets.length < 2) {
    detachTargets(ctx, entity, instance, targets, batch);
    return;
  }
  const own = ctx.writeBatch;
  const traitStart = own.traitCount;
  const updateStart = own.updateCount;
  const hookStart = own.hookCount;
  try {
    detachTargets(ctx, entity, instance, targets, own);
  } finally {
    publishBatch(ctx, entity, own, traitStart, updateStart, hookStart, reconcileBatch);
  }
}

/** Take every target off the list. The last one leaves each time, so nothing moves. */
function detachTargets(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  targets: Entity[],
  batch: WriteBatch | undefined
): void {
  const eid = getEntityId(entity);
  for (let idx = targets.length - 1; idx >= 0; idx--) {
    const target = targets[idx];
    removeTargetAt(instance, entity, eid, targets, idx);
    finishPairRemoval(ctx, entity, instance, target, idx !== 0, batch);
  }
}

/**
 * The rest of the write phase for a pair that left both indexes, then its reconcile. Membership
 * leaves with the last target, which is when the entity has not kept the relation.
 */
function finishPairRemoval(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  target: Entity,
  kept: boolean,
  batch: WriteBatch | undefined
): void {
  instance.version++;
  if (instance.orderedTraits !== undefined) /* @cold */ {
    syncOrderedViews(ctx, instance.orderedTraits, entity, target, false, batch);
  }
  if (!kept) clearTraitMembership(ctx, entity, instance);
  if (
    instance.reconcileMembership ||
    instance.relationQueries.length ||
    instance.relationQueryIdentifiers
  ) {
    reconcileWrite(ctx, entity, batch, reconcileRelationMove, instance, target, undefined, kept);
  }
}

export function getRelationPairRecord(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair,
  out: Record<string, unknown> | undefined
) {
  if (assertsEnabled) assertEntityAlive(ctx, entity);
  const relation = pair.relation as Relation<Trait>;
  const target = pair.target;

  if (typeof target !== 'number') return undefined;

  return getPairRecord(ctx, entity, relation, target, out);
}

export function setRelationPairRecord(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair,
  value: any,
  triggerChanged?: boolean
) {
  if (assertsEnabled) {
    setRelationPairRecordWithAsserts(ctx, entity, pair, value, triggerChanged);
  } else {
    const relation = pair.relation as Relation<Trait>;
    const target = pair.target;
    if (typeof target !== 'number') return;
    if (typeof value === 'function') {
      value = value(getPairRecord(ctx, entity, relation, target));
    }
    setPairRecord(ctx, entity, relation, target, value);
    if (triggerChanged !== false) notifyPairChanged(ctx, entity, relation[$internal].trait, target);
  }
}

export function setRelationPairRecordWithAsserts(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair,
  value: any,
  triggerChanged?: boolean
) {
  assertEntityAlive(ctx, entity);
  const relation = pair.relation as Relation<Trait>;
  const target = pair.target;

  assertRelationTarget(ctx, target);
  let targetIndex = getTargetIndex(ctx, relation, entity, target);
  if (targetIndex === -1) {
    throw new Error(
      `Koota: [RELATION_PRESENT] Add the relation pair before setting it. Entity ${entity}, target ${target}, trait ${relation[$internal].trait.id}.`
    );
  }

  if (typeof value === 'function') {
    value = value(getPairRecord(ctx, entity, relation, target));
    // The callback holds no defer scope, so the pair is validated again and may have moved.
    assertEntityAlive(ctx, entity);
    assertRelationTarget(ctx, target);
    targetIndex = getTargetIndex(ctx, relation, entity, target);
    if (targetIndex === -1) {
      throw new Error(
        `Koota: [RELATION_PRESENT] The relation pair was removed during its set callback. Wrap the set in world.defer to apply the removal after the write. Entity ${entity}, target ${target}, trait ${relation[$internal].trait.id}.`
      );
    }
  }

  setPairRecordAt(ctx, entity, relation, targetIndex, value);
  if (triggerChanged !== false) notifyPairChanged(ctx, entity, relation[$internal].trait, target);
}

export /* @inline */ function assertRelationTarget(
  ctx: WorldContext,
  target: unknown
): asserts target is Entity {
  if (!isLiveRelationTarget(ctx, target)) throw createRelationTargetError(ctx, target);
}

/** Liveness in this index also establishes world membership. */
export /* @inline @pure */ function isLiveRelationTarget(
  ctx: WorldContext,
  target: unknown
): target is Entity {
  return typeof target === 'number' && isEntityAlive(ctx.entityIndex, target as Entity);
}

export const createRelationTargetError = (ctx: WorldContext, target: unknown): Error => {
  if (typeof target !== 'number') {
    return new Error(
      'Koota: [RELATION_TARGET] Adding or setting a relation requires one entity target. Wildcards and query filters cannot be written.'
    );
  }
  if (ctx.entityIndex.allocator.pageOwners[getEntityId(target as Entity) >>> 10] !== ctx) {
    return new Error(
      `Koota: [RELATION_WORLD] Relation target ${target} must belong to the source world.`
    );
  }
  return createEntityNotAliveError(target as Entity);
};

/**
 * Write a prepared pair so membership and both directions of the edge are readable, then reconcile
 * and notify. A replaced exclusive target is named so its queries reconcile with the new edge.
 */
export function commitRelationPair(
  ctx: WorldContext,
  instance: TraitInstance,
  entity: Entity,
  target: Entity,
  exclusive: boolean,
  previous: Entity | undefined,
  batch: WriteBatch | undefined
) {
  const eid = getEntityId(entity);
  const p = eid >>> 10,
    o = eid & 1023;
  const present = (instance.masks[p][o << 2] & instance.bitflag) !== 0;
  if (!present) holdTraitMembership(eid, instance);

  const page = instance.relationTargets?.[p] ?? createTargetPage(ctx, instance, p);
  if (exclusive) page[o] = target;
  else (page[o] ??= []).push(target);
  instance.version++;
  addToRelationSources(ctx, instance, entity, target);

  if (
    instance.queries.length ||
    instance.trackingQueries.length ||
    instance.anchorRelations.length ||
    instance.relationQueries.length ||
    instance.relationQueryIdentifiers
  ) /* @cold */ {
    settlePair(ctx, entity, batch, instance, previous, target, present);
  }
  if (instance.orderedTraits !== undefined) /* @cold */ {
    syncOrderedViews(ctx, instance.orderedTraits, entity, target, true, batch);
  }
  notifyTraitAdded(entity, batch, instance, target);
}

/**
 * The settle phase of a pair. Part of a batch, the relation's trait settles with the other
 * traits the add gained, and only the queries of the pair wait here.
 */
function settlePair(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch | undefined,
  instance: TraitInstance,
  previous: Entity | undefined,
  target: Entity | undefined,
  present: boolean
) {
  if (batch !== undefined && !present && target !== undefined) {
    batch.gained[batch.gainedCount++] = instance;
    // Its anchored queries are matched with the gained trait. A call is held only for the
    // queries that read the pair itself.
    if (
      instance.relationQueries.length !== 0 ||
      instance.trackingQueries.length !== 0 ||
      instance.relationQueryIdentifiers !== undefined
    ) {
      holdQueryUpdate(batch, reconcileRelationMove, instance, previous, target, true);
    }
    return;
  }
  settleWrite(ctx, entity, batch, reconcileRelationMove, instance, previous, target, present);
}

function reconcileRelationMove(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  previous: Entity | undefined,
  target: Entity | undefined,
  present: boolean
): void {
  if (instance.subscribedQueryCount && ctx.queryRoot === undefined) {
    return batchQueryUpdates(ctx, entity, reconcileRelationMove, instance, previous, target, present);
  }
  if (previous !== undefined)
    reconcileRelationQueries(ctx, instance, entity, previous, 'remove', false);
  if (target === undefined) {
    revokeTraitMembership(ctx, entity, instance.trait);
    return;
  }
  // The pair check below also updates anchored queries.
  if (!present && (instance.queries.length || instance.trackingQueries.length)) {
    reconcileTraitQueries(ctx, entity, instance, 'add');
  }
  reconcileRelationQueries(ctx, instance, entity, target, 'add', false);
  if (present && instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, 'add');
  }
}

/** Update both indexes of a scope edge before publishing the move. */
function commitScopedRelationTarget(
  ctx: WorldContext,
  data: TraitInstance,
  entity: Entity,
  previous: Entity | undefined,
  target: Entity | undefined
): void {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const page = data.relationTargets?.[pageId] ?? createTargetPage(ctx, data, pageId);
  if (previous !== undefined) {
    removeFromRelationSources(data, entity, previous, 0);
    if (target === undefined) clearPairRecords(data, eid, true);
  }
  page[eid & 1023] = target;
  if (target !== undefined) addToRelationSources(ctx, data, entity, target);
  data.version++;
}

/**
 * Take one pair out of both indexes. Returns how many targets remain on the entity, or -1 when
 * the pair was not present.
 */
function removeRelationTarget(
  data: TraitInstance,
  relation: Relation<Trait>,
  entity: Entity,
  target: Entity
): number {
  const eid = getEntityId(entity);
  const page = data.relationTargets?.[eid >>> 10];
  if (!page) return -1;
  const entry = page[eid & 1023];
  if (relation[$internal].exclusive) {
    if (entry !== target) return -1;
    clearExclusiveTarget(data, entity, eid, target);
    return 0;
  }
  const targets = entry as Entity[] | undefined;
  if (!targets) return -1;
  const idx = targets.indexOf(target);
  if (idx === -1) return -1;
  removeTargetAt(data, entity, eid, targets, idx);
  return targets.length;
}

/** Removes the one target of an exclusive relation from both indexes along with its record. */
/* @inline */
function clearExclusiveTarget(data: TraitInstance, entity: Entity, eid: number, target: Entity) {
  removeFromRelationSources(data, entity, target, 0);
  data.relationTargets![eid >>> 10][eid & 1023] = undefined;
  clearPairRecords(data, eid, true);
}

/**
 * Drops the target at an index of an entity's list. The last target moves into the gap, along
 * with its pair data and the slot an indexed relation recorded for it.
 */
/* @inline */
function removeTargetAt(
  data: TraitInstance,
  entity: Entity,
  eid: number,
  targets: Entity[],
  idx: number
): void {
  const lastIdx = targets.length - 1;
  removeFromRelationSources(data, entity, targets[idx], idx);
  if (idx !== lastIdx) targets[idx] = targets[lastIdx];
  targets.pop();
  if (data.relationSlots !== undefined) {
    const slots = data.relationSlots[eid >>> 10][eid & 1023] as number[];
    if (idx !== lastIdx) slots[idx] = slots[lastIdx];
    slots.pop();
  }
  const type = data.trait[$internal].type;
  if (type !== 'tag') removePairRecordAt(data.store, type, eid, idx, lastIdx);
}

/** Tells the queries that watch the relation that a live entity lost a pair. */
/* @inline */
function finishPairRemoval(
  ctx: WorldContext,
  data: TraitInstance,
  entity: Entity,
  target: Entity
): void {
  data.version++;
  if (data.orderedTraits !== undefined) /* @cold */ {
    syncOrderedViews(ctx, data.orderedTraits, entity, target, false, undefined);
  }
  reconcileRelationQueries(ctx, data, entity, target, 'remove', false);
}

export function removeAllRelationTargets(
  ctx: WorldContext,
  relation: Relation<Trait>,
  entity: Entity
): void {
  const relationCtx = relation[$internal];
  const data = getTraitInstance(ctx.traitInstances, relationCtx.trait);
  const eid = getEntityId(entity);
  const entry = data?.relationTargets?.[eid >>> 10]?.[eid & 1023];
  if (entry === undefined) return;
  if (relationCtx.exclusive) {
    removeRelationTarget(ctx, relation, entity, entry as Entity);
    return;
  }
  const targets = entry as Entity[];
  // The last target leaves each time, so nothing moves and the list needs no copy.
  for (let idx = targets.length - 1; idx >= 0; idx--) {
    const target = targets[idx];
    removeTargetAt(data!, entity, eid, targets, idx);
    finishPairRemoval(ctx, data!, entity, target);
  }
}

/**
 * The write and settle phases for a relation a dying entity holds. Its targets let go of it, its
 * queries are told and its own targets and records are cleared. The caller has told the pair
 * subscribers.
 */
export function removeDyingPairs(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const relationCtx = instance.trait[$internal].relation![$internal];
  const targets = getStoredRelationTargets(instance, entity);
  detachRelationTargets(instance, entity);
  const ordered = instance.orderedTraits;
  if (ordered) {
    for (let i = 0; i < targets.length; i++) {
      syncOrderedViews(ctx, ordered, entity, targets[i], false, undefined);
    }
  }
  // Other removals follow, so the entity stops holding the relation as it loses its targets. A
  // query that looks in between finds the two agree.
  clearDyingTraitMembership(ctx, entity, instance);
  reconcileDyingTraitQueries(ctx, entity, instance, targets);
  if (relationCtx.autoDestroy === 'target') queueOwnedTargets(ctx, targets);
  const eid = getEntityId(entity);
  const exclusive = relationCtx.exclusive;
  if (clearDyingTargets(instance, eid, exclusive)) clearPairRecords(instance, eid, exclusive);
}

function notifyViewChanged(_ctx: WorldContext, _child: Entity, view: RelationView) {
  view.changed();
}

/**
 * Keep the ordered views of a relation in step with one pair. The list is written here. A view
 * that changes then reports a write on its parent, which is the notify phase of this write.
 */
export function syncOrderedViews(
  ctx: WorldContext,
  traits: TraitInstance<OrderedRelation>[],
  child: Entity,
  parent: Entity,
  added: boolean,
  batch: WriteBatch | undefined
) {
  const eid = getEntityId(parent);
  for (let i = 0; i < traits.length; i++) {
    const data = traits[i];
    if (!(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) continue;
    // A dying parent takes its view with it.
    if (!added && !isEntityAlive(ctx.entityIndex, parent)) continue;
    const view = data.trait[$internal].get(ctx, eid, data.store) as RelationView;
    if (added) view.appendFromRelation(child);
    else if (!view.removeFromRelation(child)) continue;
    notifyWrite(ctx, child, batch, notifyViewChanged, view);
  }
}
