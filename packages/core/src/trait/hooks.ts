import { syncTraitQuiet } from '../archetype/graph';
import { holdEmit } from '../command/batch';
import { beginDefer, endDefer } from '../command/buffer';
import type { WriteBatch } from '../command/types';
import { isEntityAllocated } from '../entity/entity-index';
import { flagEntity } from '../entity/flags';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import {
  addSubscriber,
  createHook,
  emit,
  hasSubscribers,
  removeSubscriber,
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
 * Drop the subscribers of an entity that its flag says it can have, so a recycled id never
 * inherits them. Instances that no longer hold any are pruned from the index here.
 */
export function clearEntitySubscriptions(ctx: WorldContext, entity: Entity) {
  const id = getEntityId(entity);
  ctx.entityFlags[id >>> 10]![id & 1023] &= ~8;
  for (const instance of ctx.entitySubscribedInstances) {
    unsubscribeEntity(instance.addHook, entity);
    unsubscribeEntity(instance.removeHook, entity);
    unsubscribeEntity(instance.changeHook, entity);
    syncTraitQuiet(ctx, instance);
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

/** Whether the writes of a watched trait are heard only by subscribers of single entities. */
function hearsOwnWrites(data: TraitInstance): boolean {
  const hook = data.changeHook;
  return (
    hook.entityCount !== 0 &&
    hook.count === hook.entityCount &&
    data.changedStamps === null &&
    data.changeWatchers.length === 0 &&
    data.valueQueries === null
  );
}

/**
 * Tells of the writes a walk noted, given as entities and the place in the walk's traits of the
 * one each of them wrote. A write can owe three things, and each is a pass of its own that runs
 * only when some trait of the walk asks for it. A write somebody hears of is dropped unless its
 * entity holds the trait, which a walk whose entities are known to hold what they wrote has no
 * need of. A write that only subscribers of single entities would hear of is dropped for an
 * entity that has none. A trait that keeps stamps has its writes stamped. Then whoever hears of a
 * write is told. Every write is stamped before anyone hears of the first, so a listener finds all
 * of them.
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
  let own = false;
  for (let i = 0; i < written.length; i++) {
    const data = written[i];
    data.version++;
    if (data.changedStamps !== null) stamped = true;
    if (data.changeWatchers.length !== 0 || data.valueQueries !== null) watchers = true;
    if (hearsWrites(data)) hears = true;
    // With fewer entities followed than writes noted, some of the writes are heard by nobody.
    if (data.changeHook.entityCount < count && hearsOwnWrites(data)) own = true;
  }
  if (own) count = dropUnfollowedChanges(ctx, entities, traits, instances, count);
  if (hears && !held) count = dropUnheldChanges(ctx, entities, traits, instances, count);
  if (stamped) stampWalkChanges(ctx, entities, traits, instances, count);
  if (!hears || count === 0) return;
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
 * Drops the writes of a trait that only subscribers of single entities hear of, for the entities
 * that have none, by moving the others to the front of the two lists. Returns how many are left.
 * A walk goes through entities page by page, so a page of flags is found again only when it
 * differs from the one before.
 */
function dropUnfollowedChanges(
  ctx: WorldContext,
  entities: Int32Array,
  traits: Uint16Array,
  instances: TraitInstance[],
  count: number
) {
  // The traits of the walk that are heard this way, as a bit for each place.
  if (instances.length > 31) return count;
  let own = 0;
  for (let j = 0; j < instances.length; j++) if (hearsOwnWrites(instances[j])) own |= 1 << j;
  const flags = ctx.entityFlags;
  let page: Uint8Array | undefined;
  let pageId = -1;
  let kept = 0;
  for (let i = 0; i < count; i++) {
    const entity = entities[i];
    const trait = traits[i];
    if ((own >>> trait) & 1) {
      const eid = getEntityId(entity as Entity);
      if (eid >>> 10 !== pageId) {
        pageId = eid >>> 10;
        page = flags[pageId];
      }
      if (page === undefined || (page[eid & 1023] & 8) === 0) continue;
    }
    entities[kept] = entity;
    traits[kept++] = trait;
  }
  return kept;
}

/**
 * Drops the writes somebody would hear of whose entity does not hold the trait, by moving the
 * others to the front of the two lists. Returns how many are left.
 */
function dropUnheldChanges(
  ctx: WorldContext,
  entities: Int32Array,
  traits: Uint16Array,
  instances: TraitInstance[],
  count: number
) {
  let kept = 0;
  for (let i = 0; i < count; i++) {
    const entity = entities[i];
    const trait = traits[i];
    const data = instances[trait];
    if (hearsWrites(data) && !holdsTrait(ctx, getEntityId(entity as Entity), data)) continue;
    entities[kept] = entity;
    traits[kept++] = trait;
  }
  return kept;
}

/**
 * Stamps the writes a walk noted. A walk writes the same few traits over and over and goes
 * through entities page by page, so a trait's stamps and their page are found again only when
 * they differ from the ones before.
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
  if (entity !== undefined) {
    ctx.entitySubscribedInstances.add(instance);
    flagEntity(ctx, getEntityId(entity), 8);
  }
  // Leaving a machine notifies through its marker, so an observed state needs it to exist.
  if (event === 'removeHook' && trait[$internal].kind === 'machine') {
    ensureTraitInstance(ctx, trait[$internal].machine!.trait);
  }
  const hook = instance[event];
  const resolved = resolveHookCallback(ctx, input, callback);
  addSubscriber(hook, entity, resolved);
  instance.quiet = false;
  if (event === 'changeHook') watchWrites(ctx, instance);
  const stop =
    event !== 'changeHook' && isRelationPair(input) && input.targetQuery
      ? subscribeRelationFilter(ctx, instance, input, event === 'addHook', callback, entity)
      : undefined;
  return () => {
    removeSubscriber(hook, ctx.entityIndex, entity, resolved);
    syncTraitQuiet(ctx, instance);
    stop?.();
  };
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
  addSubscriber(hook, entity, callback);
  return () => {
    removeSubscriber(hook, ctx.entityIndex, entity, callback);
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

/** Backs onTraitRegister. Reports every trait a world registers from now on. */
export function subscribeTraitRegister(ctx: WorldContext, callback: (trait: Trait) => void) {
  return subscribeSet(ctx.traitRegisterSubscriptions, callback);
}
