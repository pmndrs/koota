import { syncTraitQuiet } from '../archetype/graph';
import { holdEmit } from '../command/batch';
import { beginDefer, endDefer } from '../command/buffer';
import type { WriteBatch } from '../command/types';
import { isEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import {
  createHook,
  emit,
  hasSubscribers,
  subscribeAll,
  subscribeEntity,
  subscribeHook,
  subscribeSet,
  unsubscribeEntity,
} from '../hook/hook';
import type { Hook, Subscriber } from '../hook/types';
import { isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { subscribeEnter, subscribeExit } from '../query/hooks';
import { resolveTargetQuery } from '../query/query';
import { reconcileChange, reconcileChangedTracking } from '../query/reconciliation';
import { ensureQueryInstance } from '../query/registry';
import { holdsEntity } from '../query/sources';
import { batchQueryUpdates } from '../query/updates';
import { isRelationPair } from '../relation/relation';
import { getRelationSources } from '../relation/targets';
import type { QueryRelationPair, Relation } from '../relation/types';
import type { WorldContext } from '../world/types';
import { holdsTrait, readStampPage, watchWrites, writePageStamp, writeStamp } from './membership';
import { ensureTraitInstance, getTraitInstance, hasTraitInstance, registerTrait } from './registry';
import { resolveTrait } from './trait';
import type { RelationFilterHooks, Stamps, Trait, TraitHookInput, TraitInstance } from './types';

/**
 * Drop entity subscribers so a recycled id never inherits them. Instances that no longer hold
 * any are pruned from the index here.
 */
export function clearEntitySubscriptions(ctx: WorldContext, entity: Entity) {
  for (const instance of ctx.entitySubscribedInstances) {
    unsubscribeEntity(instance.addHook, entity);
    unsubscribeEntity(instance.removeHook, entity);
    unsubscribeEntity(instance.changeHook, entity);
    syncTraitQuiet(instance);
    instance.machine?.byEntity.delete(entity);
    const filters = instance.relationFilterHooks;
    if (filters !== null) {
      for (const hooks of filters.values()) {
        unsubscribeEntity(hooks.added, entity);
        unsubscribeEntity(hooks.removed, entity);
      }
    }
    if (
      (filters === null || filters.size === 0) &&
      instance.addHook.entityCount === 0 &&
      instance.removeHook.entityCount === 0 &&
      instance.changeHook.entityCount === 0 &&
      (instance.machine === undefined || instance.machine.byEntity.size === 0)
    ) {
      ctx.entitySubscribedInstances.delete(instance);
    }
  }
}

/** @inline */
function findTraitMembership(ctx: WorldContext, entity: Entity, trait: Trait) {
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined) return;
  if (!holdsTrait(ctx, getEntityId(entity), data)) return;
  return data;
}

/** Whether anyone hears of a write to the trait when it happens. */
/* @inline @pure */ function hearsWrites(data: TraitInstance): boolean {
  return (
    hasSubscribers(data.changeHook) || data.changeWatchers.length !== 0 || data.valueQueries !== null
  );
}

/**
 * Tells of the writes a walk noted, given as entities and the place in the walk's traits of the
 * one each of them wrote. Every write is stamped before anyone hears of the first, so a listener
 * finds all of them. A walk whose entities are known to hold what they wrote says so, and any
 * other has each write checked before somebody hears of it.
 */
export function notifyWalkChanges(
  ctx: WorldContext,
  entities: Int32Array,
  traits: Uint16Array,
  instances: TraitInstance[],
  written: TraitInstance[],
  count: number,
  held: boolean
) {
  let stamped = false;
  let hears = false;
  let watchers = false;
  for (let i = 0; i < written.length; i++) {
    const data = written[i];
    if (data.changedStamps !== null) stamped = true;
    if (data.changeWatchers.length !== 0 || data.valueQueries !== null) watchers = true;
    if (hearsWrites(data)) hears = true;
  }
  if (!hears) return stampWalkChanges(ctx, entities, traits, instances, count);
  // With nothing to check and nothing to stamp, every write is told of as the walk noted it.
  if (held && !stamped) for (let i = 0; i < written.length; i++) written[i].version++;
  else count = markWalkChanges(ctx, entities, traits, instances, count, held);
  if (count === 0) return;
  beginDefer(ctx);
  try {
    // The Changed queries with listeners reconcile on every write before a change subscriber runs.
    if (watchers) {
      batchQueryUpdates(ctx, null, refreshWalkWatchers, entities, traits, instances, count);
    }
    for (let i = 0; i < count; i++) emit(instances[traits[i]].changeHook, entities[i] as Entity);
  } finally {
    endDefer(ctx);
  }
}

/**
 * Stamps the writes of a walk nobody hears of. A walk writes the same few traits over and over
 * and goes through entities page by page, so a trait's stamps and their page are found again
 * only when they differ from the ones before.
 */
function stampWalkChanges(
  ctx: WorldContext,
  entities: Int32Array,
  traits: Uint16Array,
  instances: TraitInstance[],
  count: number
) {
  const now = ctx.reads;
  let trait = -1;
  let stamps: Stamps | null = null;
  let page: Float64Array | undefined;
  let pageId = -1;
  for (let i = 0; i < count; i++) {
    if (traits[i] !== trait) {
      trait = traits[i];
      instances[trait].version++;
      stamps = instances[trait].changedStamps;
      pageId = -1;
    }
    if (stamps === null) continue;
    const eid = getEntityId(entities[i] as Entity);
    if (eid >>> 10 !== pageId) {
      pageId = eid >>> 10;
      page = readStampPage(stamps, eid);
    }
    writePageStamp(page!, eid, now);
  }
}

/**
 * Stamps the writes of a walk somebody hears of and moves the ones to tell of to the front of
 * the two lists. Returns how many those are.
 */
function markWalkChanges(
  ctx: WorldContext,
  entities: Int32Array,
  traits: Uint16Array,
  instances: TraitInstance[],
  count: number,
  held: boolean
) {
  const now = ctx.reads;
  let trait = -1;
  let data = instances[0];
  let hears = false;
  let heard = 0;
  for (let i = 0; i < count; i++) {
    if (traits[i] !== trait) {
      trait = traits[i];
      data = instances[trait];
      hears = hearsWrites(data);
    }
    const entity = entities[i] as Entity;
    const eid = getEntityId(entity);
    if (!held && !holdsTrait(ctx, eid, data)) continue;
    data.version++;
    if (data.changedStamps !== null) writeStamp(data.changedStamps, eid, now);
    if (!hears) continue;
    if (heard !== i) {
      entities[heard] = entity;
      traits[heard] = trait;
    }
    heard++;
  }
  return heard;
}

function refreshWalkWatchers(
  ctx: WorldContext,
  _root: null,
  entities: Int32Array,
  traits: Uint16Array,
  instances: TraitInstance[],
  count: number
) {
  for (let i = 0; i < count; i++) {
    reconcileChangedTracking(ctx, entities[i] as Entity, instances[traits[i]]);
  }
}

/** Notify after a validated write. A removed trait has no change to publish. */
export function notifyChanged(ctx: WorldContext, entity: Entity, trait: Trait) {
  const data = findTraitMembership(ctx, entity, trait);
  if (data) notifyTraitChanged(ctx, entity, data);
}

/** The caller must validate membership and finish the write without reentering the core. */
export /* @inline */ function notifyTraitChanged(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance
) {
  data.version++;
  if (data.watched) {
    notifyChangeSubscribers(ctx, entity, data, undefined);
  }
}

/**
 * Stamps a write and tells whoever hears of it when it happens: the trait's change subscribers
 * and the Changed queries that have listeners. With none of them the stamp is the whole record,
 * and a run of a Changed query reads it later. The rest hold one scope, so every notification
 * sees the write before any structural work that follows from it.
 */
export function notifyChangeSubscribers(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  target?: Entity
) {
  if (data.changedStamps !== null) stampChange(data.changedStamps, entity, ctx.reads);
  if (target === undefined && !hearsWrites(data)) return;
  beginDefer(ctx);
  try {
    if (
      data.changeWatchers.length !== 0 ||
      data.valueQueries !== null ||
      (target !== undefined && data.trackingQueries.length !== 0)
    ) {
      reconcileChange(ctx, entity, data, target);
    }
    emit(data.changeHook, entity, target);
  } finally {
    endDefer(ctx);
  }
}

/** A call of its own, so a trait nobody tracks carries no stamp code where it is written. */
function stampChange(stamps: Stamps, entity: Entity, now: number) {
  writeStamp(stamps, getEntityId(entity), now);
}

export function notifyPairChanged(ctx: WorldContext, entity: Entity, trait: Trait, target: Entity) {
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined) return;
  const index = getEntityId(entity);
  if ((data.masks[index >>> 10][(index & 1023) << 2] & data.bitflag) === 0) return;
  data.version++;
  if (data.trackingQueries.length !== 0 || hasSubscribers(data.changeHook)) {
    notifyChangeSubscribers(ctx, entity, data, target);
  }
}

/**
 * The notify phase of an added trait or pair. Add hooks see the initial value first. Part of a
 * batch, they wait until every write of the batch is in place.
 */
export /* @inline */ function notifyTraitAdded(
  entity: Entity,
  batch: WriteBatch | undefined,
  data: TraitInstance,
  target: string | number | undefined
) {
  if (batch === undefined) emitTraitAdded(entity, data, target);
  else holdTraitAdded(batch, data, target);
}

/** The add hooks of a trait or pair, held only when the trait has a subscriber to call. */
export function holdTraitAdded(
  batch: WriteBatch,
  data: TraitInstance,
  target: string | number | undefined
) {
  const added = data.addHook;
  const changed = data.changeHook;
  if (added.count !== 0 || changed.count !== 0) holdEmit(batch, added, target, changed);
}

/** @inline */
export function emitTraitAdded(
  entity: Entity,
  data: TraitInstance,
  target: string | number | undefined
) {
  emit(data.addHook, entity, target);
  emit(data.changeHook, entity, target);
}

/** Scope moves and key replacements tell the old target after the new one is in place. */
export function notifyReplacedTarget(
  entity: Entity,
  batch: WriteBatch | undefined,
  data: TraitInstance,
  target: string | number
) {
  if (batch === undefined) emit(data.removeHook, entity, target);
  else holdEmit(batch, data.removeHook, target, undefined);
}

/** Attaches a callback to a trait hook after resolving its entity, exact target or relation filter. */
function subscribeTrait(
  ctx: WorldContext,
  entity: Entity | undefined,
  event: 'addHook' | 'removeHook' | 'changeHook',
  input: TraitHookInput,
  callback: Subscriber<any>
) {
  if (entity !== undefined && !isEntityAllocated(ctx.entityIndex, entity)) return () => {};
  const trait = resolveHookTrait(input);
  if (!hasTraitInstance(ctx.traitInstances, trait)) registerTrait(ctx, trait);
  const instance = getTraitInstance(ctx.traitInstances, trait)!;
  if (entity !== undefined) ctx.entitySubscribedInstances.add(instance);
  // Leaving a machine notifies through its marker, so an observed state needs it to exist.
  if (event === 'removeHook' && trait[$internal].kind === 'machine') {
    ensureTraitInstance(ctx, trait[$internal].machine!.trait);
  }
  return subscribeHook(ctx, callback, (listener) => {
    const resolved = resolveHookCallback(ctx, input, listener);
    const unsubscribe =
      entity === undefined
        ? subscribeAll(instance[event], resolved)
        : subscribeEntity(instance[event], ctx.entityIndex, entity, resolved);
    instance.quiet = false;
    if (event === 'changeHook') watchWrites(ctx, instance);
    if (event === 'changeHook' || !isRelationPair(input) || !input.targetQuery) {
      return () => {
        unsubscribe();
        syncTraitQuiet(instance);
      };
    }
    const stop = subscribeRelationFilter(ctx, instance, input, event === 'addHook', listener, entity);
    return () => {
      unsubscribe();
      syncTraitQuiet(instance);
      stop();
    };
  });
}

/** Backs onAdd. With an entity it reports only that entity. */
export function subscribeAdd(
  ctx: WorldContext,
  entity: Entity | undefined,
  input: TraitHookInput,
  callback: Subscriber<any>
) {
  return subscribeTrait(ctx, entity, 'addHook', input, callback);
}

/** Backs onRemove. With an entity it reports only that entity. */
export function subscribeRemove(
  ctx: WorldContext,
  entity: Entity | undefined,
  input: TraitHookInput,
  callback: Subscriber<any>
) {
  return subscribeTrait(ctx, entity, 'removeHook', input, callback);
}

/** Backs onChange. With an entity it reports only that entity. */
export function subscribeChange(
  ctx: WorldContext,
  entity: Entity | undefined,
  input: TraitHookInput,
  callback: Subscriber<any>
) {
  return subscribeTrait(ctx, entity, 'changeHook', input, callback);
}

/**
 * The hooks of one relation filter in one world. An entity holds the filter's pair while one of
 * its targets matches the filter, so a target entering or leaving the filter adds or removes
 * that pair for every source of the target. A pair added to or removed from the entity itself
 * reaches the same subscribers through the relation's own hooks.
 */
function ensureRelationFilterHooks(
  ctx: WorldContext,
  instance: TraitInstance,
  pair: QueryRelationPair
): RelationFilterHooks {
  const index = (instance.relationFilterHooks ??= new Map());
  let hooks = index.get(pair);
  if (hooks !== undefined) return hooks;

  const targetQuery = resolveTargetQuery(pair.targetQuery);
  const added = createHook();
  const removed = createHook();
  // The filter reports a target once as it enters and once as it leaves.
  const notify = (hook: Hook, target: Entity) => {
    const sources = getRelationSources(ctx, pair.relation as Relation<Trait>, target);
    for (let i = 0; i < sources.length; i++) emit(hook, sources[i], target);
  };
  const stopEnter = subscribeEnter(ctx, targetQuery, (target) => notify(added, target));
  const stopExit = subscribeExit(ctx, targetQuery, (target) => notify(removed, target));

  hooks = {
    added,
    removed,
    stop: () => {
      stopEnter();
      stopExit();
    },
  };
  index.set(pair, hooks);
  return hooks;
}

/**
 * Subscribe to a relation filter's pair being added or removed by its target entering or leaving
 * the filter. With an entity, only that entity's pairs are reported.
 */
function subscribeRelationFilter(
  ctx: WorldContext,
  instance: TraitInstance,
  pair: QueryRelationPair,
  added: boolean,
  callback: Subscriber<any>,
  entity?: Entity
): () => void {
  const hooks = ensureRelationFilterHooks(ctx, instance, pair);
  const hook = added ? hooks.added : hooks.removed;
  const unsubscribe =
    entity === undefined
      ? subscribeAll(hook, callback)
      : subscribeEntity(hook, ctx.entityIndex, entity, callback);
  return () => {
    unsubscribe();
    const index = instance.relationFilterHooks!;
    if (hooks.added.count === 0 && hooks.removed.count === 0 && index.get(pair) === hooks) {
      hooks.stop();
      index.delete(pair);
    }
  };
}

/** Resolve the trait that backs a hook input so subscriptions attach to one trait instance. */
function resolveHookTrait(input: TraitHookInput): Trait {
  if (isIdentifierPair(input)) return input.identifier[$internal].trait;
  if (isRelationPair(input)) return input.relation[$internal].trait;
  return resolveTrait(input);
}

/** Exact terms filter by key or target. A relation wildcard observes every target. */
function resolveHookCallback(
  ctx: WorldContext,
  input: TraitHookInput,
  callback: Subscriber<any>
): Subscriber<any> {
  if (isIdentifierPair(input)) {
    return (entity, target) => {
      if (target === input.target) callback(entity, target);
    };
  }
  if (!isRelationPair(input)) return callback;

  const pairTargetQuery = input.targetQuery;
  if (pairTargetQuery) {
    const targetQuery = resolveTargetQuery(pairTargetQuery);

    return (entity: Entity, target?: Entity) => {
      // The filter's member set answers for one target, so the cost does not follow its matches.
      if (target !== undefined && holdsEntity(ctx, ensureQueryInstance(ctx, targetQuery), target)) {
        callback(entity, target);
      }
    };
  }

  const pairTarget = input.target;
  if (pairTarget === '*') return callback;

  return (entity: Entity, target?: Entity) => {
    if (target === pairTarget) callback(entity, target);
  };
}

/** Backs onTraitRegistered. Reports every trait a world registers from now on. */
export function subscribeTraitRegistered(ctx: WorldContext, callback: (trait: Trait) => void) {
  return subscribeSet(ctx, ctx.traitRegisteredSubscriptions, callback);
}
