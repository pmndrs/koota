import { holdEmit } from '../command/batch';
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
import { ensureQueryInstance } from '../query/registry';
import { isRelationPair } from '../relation/relation';
import { getRelationSources } from '../relation/targets';
import type { QueryRelationPair, Relation } from '../relation/types';
import type { WorldContext } from '../world/types';
import { ensureTraitInstance, getTraitInstance, hasTraitInstance, registerTrait } from './registry';
import { resolveTrait } from './trait';
import type { RelationFilterHooks, Trait, TraitHookInput, TraitInstance } from './types';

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
  const index = getEntityId(entity);
  if ((data.masks[index >>> 10][(index & 1023) << 2] & data.bitflag) === 0) return;
  return data;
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
  if (data.reconcileWrite !== undefined || data.changeHook.count) {
    notifyChangeSubscribers(ctx, entity, data);
  }
}

/**
 * Query reconciliation can call user hooks too. Hold one scope across tracking queries and
 * trait subscribers so every notification sees the write before structural follow-up work.
 */
export function notifyChangeSubscribers(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  target?: Entity
) {
  beginDefer(ctx);
  try {
    const reconcile = data.reconcileWrite;
    if (reconcile === undefined) emitSubscribers(data.changeHook, entity, target);
    else {
      reconcile(ctx, entity, data, target);
      emit(data.changeHook, entity, target);
    }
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
  if (data.reconcileWrite !== undefined || hasSubscribers(data.changeHook)) {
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
      if (target !== undefined && ensureQueryInstance(ctx, targetQuery).entities.has(target)) {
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
