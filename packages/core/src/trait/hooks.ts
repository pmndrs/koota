import { holdsTrait, setStamp, touchStampBlock, writeStamp } from './membership';
import { beginDefer, endDefer } from '../command/buffer';
import type { WriteBatch } from '../command/types';
import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import {
  createHook,
  emit,
  emitSubscribers,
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
import { reconcileChangedTracking } from '../query/reconciliation';
import { ensureQueryInstance } from '../query/registry';
import { holdsEntity } from '../query/sources';
import { batchQueryUpdates } from '../query/updates';
import { isRelationPair } from '../relation/relation';
import { getRelationSources } from '../relation/targets';
import type { QueryRelationPair, Relation } from '../relation/types';
import type { WorldContext } from '../world/types';
import { ensureTraitInstance, getTraitInstance, hasTraitInstance, registerTrait } from './registry';
import { resolveTrait } from './trait';
import type {
  AddBatch,
  RelationFilterHooks,
  Slot,
  Subscriber,
  Subscriptions,
  Trait,
  TraitHookInput,
  TraitInstance,
} from './types';

/**
 * Advances whenever a trait gains or loses a subscriber, a query or a tracker, in any world. An
 * archetype remembers whether anything listens to its traits and asks again when this has moved.
 */
export const listeners = { revision: 0 };

export function createSubscriptions(): Subscriptions {
  return { all: new Set(), byEntity: [], count: 0, entityCount: 0 };
}

/** @inline @pure */
export function hasSubscribers(subs: Subscriptions): boolean {
  return subs.count !== 0;
}

/** Registers a world subscriber and returns the function that removes it. */
export function subscribeAll(subs: Subscriptions, callback: Subscriber<any>): () => void {
  if (!subs.all.has(callback)) {
    subs.all.add(callback);
    subs.count++;
    listeners.revision++;
  }
  return () => {
    if (subs.all.delete(callback)) {
      subs.count--;
      listeners.revision++;
    }
  };
}

/**
 * Registers a subscriber for one entity. The index is the world's own, which tells the returned
 * function whether the entity still lives.
 */
export function subscribeEntity(
  subs: Subscriptions,
  index: EntityIndex,
  entity: Entity,
  callback: Subscriber<any>
): () => void {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const offset = eid & 1023;

  let page = subs.byEntity[pageId];
  if (!page) page = subs.byEntity[pageId] = [];

  const slot = page[offset];
  if (slot === undefined) {
    page[offset] = callback;
    subs.entityCount++;
    subs.count++;
    listeners.revision++;
  } else if (typeof slot === 'function') {
    if (slot !== callback) {
      page[offset] = new Set([slot, callback]);
    }
  } else {
    slot.add(callback);
  }

  return () => {
    // A dead entity was cleared on destroy and its id may now belong to another entity.
    if (!isEntityAlive(index, entity)) return;
    const current = page[offset];
    if (current === undefined) return;
    if (current === callback) {
      page[offset] = undefined;
      subs.entityCount--;
      subs.count--;
      listeners.revision++;
    } else if (typeof current !== 'function' && current.delete(callback) && current.size === 0) {
      page[offset] = undefined;
      subs.entityCount--;
      subs.count--;
      listeners.revision++;
    }
  };
}

/** Drop every entity subscriber for an entity so a recycled id never inherits them. */
function clearEntity(subs: Subscriptions, entity: Entity) {
  if (subs.entityCount === 0) return;
  const eid = getEntityId(entity);
  const page = subs.byEntity[eid >>> 10];
  if (!page) return;
  const slot = page[eid & 1023];
  if (slot === undefined) return;
  page[eid & 1023] = undefined;
  subs.entityCount--;
  subs.count--;
  listeners.revision++;
}

/**
 * Invoke world subscribers then entity subscribers. The entity slot is read
 * after the world subscribers run so one of them can unsubscribe it. Plain
 * traits call with the entity alone so callbacks keep their one argument arity.
 */
/** @inline */
export function emit(subs: Subscriptions, entity: Entity, target?: string | number) {
  if (hasSubscribers(subs)) emitSubscribers(subs, entity, target);
}

/**
 * Exported so the inline guard in emit can expand in other modules. Callers hold a defer scope,
 * the operation's own for add, remove and destroy hooks and one opened around change hooks, so
 * structural changes a hook makes apply once the operation that reached it ends.
 */
export function emitSubscribers(subs: Subscriptions, entity: Entity, target?: string | number) {
  if (target === undefined) {
    for (const sub of subs.all) sub(entity);
    const slot = getSlot(subs, entity);
    if (slot === undefined) return;
    if (typeof slot === 'function') slot(entity);
    else for (const sub of slot) sub(entity);
  } else {
    for (const sub of subs.all) sub(entity, target);
    const slot = getSlot(subs, entity);
    if (slot === undefined) return;
    if (typeof slot === 'function') slot(entity, target);
    else for (const sub of slot) sub(entity, target);
  }
}

/** A destroy made by a subscriber is deferred, so the entity still owns its slot here. */
/** @inline @pure */
function getSlot(subs: Subscriptions, entity: Entity): Slot | undefined {
  if (subs.entityCount === 0) return undefined;
  const eid = getEntityId(entity);
  const page = subs.byEntity[eid >>> 10];
  return page && page[eid & 1023];
}

/**
 * Drop entity subscribers so a recycled id never inherits them. Instances that no longer hold
 * any are pruned from the index here.
 */
export function clearEntitySubscriptions(ctx: WorldContext, entity: Entity) {
  for (const instance of ctx.entitySubscribedInstances) {
    unsubscribeEntity(instance.addHook, entity);
    unsubscribeEntity(instance.removeHook, entity);
    unsubscribeEntity(instance.changeHook, entity);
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
    hasSubscribers(data.changeSubscriptions) ||
    data.changeWatchers.length !== 0 ||
    data.valueQueries !== null
  );
}

/**
 * Tells of the writes a walk made, given as entities and the trait each of them wrote. A walk
 * writes the same few traits over and over, so a trait's instance is found again only when the
 * trait differs from the one before. A write nobody hears of at once is only stamped. Every
 * write is stamped before anyone hears of the first, so a listener finds all of them.
 */
export function notifyWalkChanges(
  ctx: WorldContext,
  entities: Entity[],
  traits: Trait[],
  count: number
) {
  const now = ctx.reads;
  let trait: Trait | undefined;
  let data: TraitInstance | undefined;
  let stamps: Float64Array[] | null = null;
  let block = -1;
  let heard = 0;
  for (let i = 0; i < count; i++) {
    if (traits[i] !== trait) {
      trait = traits[i];
      data = getTraitInstance(ctx.traitInstances, trait);
      stamps =
        data !== undefined && data.stamps !== null && !hearsWrites(data) ? data.stamps.changed : null;
      block = -1;
    }
    if (data === undefined) continue;
    const entity = entities[i];
    const eid = getEntityId(entity);
    if (stamps !== null) {
      data.version++;
      setStamp(stamps, eid, now);
      // A walk goes through entities in runs of one block, which is touched once for the run.
      if (eid >> 4 !== block) {
        block = eid >> 4;
        touchStampBlock(stamps, eid, now);
      }
    } else if (holdsTrait(ctx, eid, data)) {
      data.version++;
      if (data.stamps !== null) writeStamp(data.stamps.changed, eid, now);
      if (hearsWrites(data)) {
        // The writes somebody hears of move to the front of the two lists.
        entities[heard] = entity;
        traits[heard++] = trait;
      }
    }
  }
  if (heard !== 0) publishWalkChanges(ctx, entities, traits, heard);
}

/** The Changed queries with listeners settle on every write before a change subscriber runs. */
function publishWalkChanges(ctx: WorldContext, entities: Entity[], traits: Trait[], count: number) {
  beginDefer(ctx);
  try {
    batchQueryUpdates(ctx, null, refreshWalkWatchers, entities, traits, count);
    let trait: Trait | undefined;
    let data: TraitInstance | undefined;
    for (let i = 0; i < count; i++) {
      if (traits[i] !== trait) {
        trait = traits[i];
        data = getTraitInstance(ctx.traitInstances, trait);
      }
      emit(data!.changeSubscriptions, entities[i]);
    }
  } finally {
    endDefer(ctx);
  }
}

function refreshWalkWatchers(
  ctx: WorldContext,
  _root: null,
  entities: Entity[],
  traits: Trait[],
  count: number
) {
  for (let i = 0; i < count; i++) {
    reconcileChangedTracking(ctx, entities[i], getTraitInstance(ctx.traitInstances, traits[i])!);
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
  if (data.stamps !== null || hasSubscribers(data.changeSubscriptions)) {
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
  if (data.stamps !== null) writeStamp(data.stamps.changed, getEntityId(entity), ctx.reads);
  if (target === undefined && !hearsWrites(data)) return;
  beginDefer(ctx);
  try {
    if (
      data.changeWatchers.length !== 0 ||
      data.valueQueries !== null ||
      (target !== undefined && data.trackingQueries.length !== 0)
    ) {
      if (
        data.subscribedQueryCount &&
        (data.changeWatchers.length > 1 || data.valueQueries !== null || target !== undefined)
      ) {
        batchQueryUpdates(ctx, entity, reconcileChangedTracking, data, target);
      } else reconcileChangedTracking(ctx, entity, data, target);
    }
    emit(data.changeSubscriptions, entity, target);
  } finally {
    endDefer(ctx);
  }
}

export function notifyPairChanged(ctx: WorldContext, entity: Entity, trait: Trait, target: Entity) {
  const data = getTraitInstance(ctx.traitInstances, trait);
  if (data === undefined) return;
  const index = getEntityId(entity);
  if ((data.masks[index >>> 10][(index & 1023) << 2] & data.bitflag) === 0) return;
  data.version++;
  if (data.trackingQueries.length !== 0 || hasSubscribers(data.changeSubscriptions)) {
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
  if (entity !== undefined && !isEntityAlive(ctx.entityIndex, entity)) return () => {};
  const trait = resolveHookTrait(input);
  if (!hasTraitInstance(ctx.traitInstances, trait)) registerTrait(ctx, trait);
  const instance = getTraitInstance(ctx.traitInstances, trait)!;
  if (entity !== undefined) ctx.entitySubscribedInstances.add(instance);
  if (event === 'changeHook') ctx.trackingRevision++;
  else if (event === 'removeHook') {
    // A removal only looks for subscribers among the traits marked here. Leaving a machine
    // notifies through its marker, so observing a state marks the marker.
    const observed = ctx.observedRemovals;
    const target =
      trait[$internal].kind === 'machine'
        ? ensureTraitInstance(ctx, trait[$internal].machine!.trait)
        : instance;
    while (observed.length <= target.generationId) observed.push(0);
    observed[target.generationId] |= target.bitflag;
  }
  return subscribeHook(ctx, callback, (listener) => {
    const resolved = resolveHookCallback(ctx, input, listener);
    const unsubscribe =
      entity === undefined
        ? subscribeAll(instance[event], resolved)
        : subscribeEntity(instance[event], ctx.entityIndex, entity, resolved);
    if (event === 'changeHook' || !isRelationPair(input) || !input.targetQuery) {
      return unsubscribe;
    }
    const stop = subscribeRelationFilter(ctx, instance, input, event === 'addHook', listener, entity);
    return () => {
      unsubscribe();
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
