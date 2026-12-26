import { subscribeHook } from '../hook/hook';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { $internal } from '../internal';
import { getTraitInstance } from '../trait/registry';
import { isQuery } from './query';
import { isEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { createSlotPage, setPage } from '../entity/page-table';
import { flagTarget } from '../relation/targets';
import type { RelationPair } from '../relation/types';
import { ensureInlineQuery, ensureQueryInstance, findTargetShape, watchQuery } from './registry';
import type {
  Query,
  QueryInstance,
  QueryParameter,
  QuerySubscriber,
  QuerySubscription,
  QuerySubscriptions,
  TargetShape,
  TargetSubscriptions,
} from './types';

/** Count a subscribed query on the world and once on every input that can change its membership. */
function countSubscribedQuery(query: QueryInstance, delta: 1 | -1) {
  const ctx = query.ctx;
  ctx.subscribedQueryCount += delta;
  const inputs = new Set(query.traitInstances);
  if (query.filters) {
    for (const pair of query.filters.pairs) {
      inputs.add(getTraitInstance(ctx.traitInstances, pair.relation[$internal].trait)!);
    }
  }
  for (const instance of inputs) instance.subscribedQueryCount += delta;
}

function createSubscriptions(): QuerySubscriptions {
  return Object.assign(new Map<QuerySubscriber, QuerySubscription>(), {
    dependents: undefined,
    delivery: undefined,
  });
}

/** Adds a callback to a set of subscribers, which holds each callback once. */
function addSubscription(subs: QuerySubscriptions, callback: QuerySubscriber): QuerySubscription {
  let subscription = subs.get(callback);
  if (!subscription) {
    subscription = { callback };
    subs.set(callback, subscription);
    subs.delivery = subs.size === 1 ? subscription : undefined;
  }
  return subscription;
}

/** Takes a subscription out of its set. False when it was out already. */
function removeSubscription(
  subs: QuerySubscriptions,
  callback: QuerySubscriber,
  subscription: QuerySubscription
): boolean {
  if (subs.get(callback) !== subscription) return false;
  subscription.callback = undefined;
  subs.delete(callback);
  subs.delivery = subs.size === 1 ? subs.values().next().value : undefined;
  return true;
}

function ensureQuerySubscriptions(query: QueryInstance, added: boolean): QuerySubscriptions {
  const key = added ? 'addSubscriptions' : 'removeSubscriptions';
  if (query[key]) return query[key];
  // A query without a list starts to work out who enters and leaves it.
  watchQuery(query.ctx, query);
  const subs = (query[key] = createSubscriptions());
  if (!(added ? query.removeSubscriptions : query.addSubscriptions)) countSubscribedQuery(query, 1);
  return subs;
}

/** Attaches a callback to the enter or exit hook of a query instance. */
export function subscribeQueryInstance(
  query: QueryInstance,
  added: boolean,
  callback: QuerySubscriber
) {
  const subs = ensureQuerySubscriptions(query, added);
  const subscription = addSubscription(subs, callback);
  return () => {
    if (removeSubscription(subs, callback, subscription)) releaseSubscriptions(query, added, subs);
  };
}

function releaseSubscriptions(query: QueryInstance, added: boolean, subs: QuerySubscriptions) {
  if (subs.size || subs.dependents?.length) return;
  const key = added ? 'addSubscriptions' : 'removeSubscriptions';
  if (query[key] === subs) {
    query[key] = null;
    if (!query.addSubscriptions && !query.removeSubscriptions) countSubscribedQuery(query, -1);
  }
}

/** Drops the subscribers of a query and of every target of its shapes. */
export function dropQuerySubscriptions(query: QueryInstance) {
  const shapes = query.targetShapes;
  if (shapes !== null) {
    for (let i = 0; i < shapes.length; i++) {
      shapes[i].subscriptions = null;
      countSubscribedTargets(shapes[i], -shapes[i].subscribed);
    }
  }
  if (!query.addSubscriptions && !query.removeSubscriptions) return;
  query.addSubscriptions = query.removeSubscriptions = null;
  countSubscribedQuery(query, -1);
}

/** Resolve the world’s instance for a query or an inline parameter list. */
function resolveQueryArgs(ctx: WorldContext, args: Query<QueryParameter[]> | QueryParameter[]) {
  return isQuery(args)
    ? ensureQueryInstance(ctx, args)
    : ensureInlineQuery(ctx, args as QueryParameter[]);
}

/**
 * Attaches a callback to the query of one target of a target shape. A target that is gone gets
 * none, since nothing can hold a pair to it and its queries stay empty.
 */
function subscribeTarget(
  ctx: WorldContext,
  shape: TargetShape,
  target: Entity,
  added: boolean,
  callback: QuerySubscriber
) {
  if (!isEntityAllocated(ctx.entityIndex, target)) return () => {};
  const id = getEntityId(target);
  const pages = (shape.subscriptions ??= []);
  const page = pages[id >>> 10] ?? setPage(pages, id >>> 10, createSlotPage<TargetSubscriptions>());
  let subscriptions = page[id & 1023];
  if (subscriptions === undefined) {
    subscriptions = page[id & 1023] = { target, add: null, remove: null };
    countSubscribedTargets(shape, 1);
    // Bit 4 of the id's target flags has a destroy let go of the subscribers.
    flagTarget(ctx, id, 4);
  }
  const held = subscriptions;
  const key = added ? 'add' : 'remove';
  const subs = (held[key] ??= createSubscriptions());
  const subscription = addSubscription(subs, callback);
  return () => {
    if (!removeSubscription(subs, callback, subscription) || subs.size !== 0) return;
    held[key] = null;
    if (held.add !== null || held.remove !== null) return;
    // A destroyed target or a reset world has let go of the subscribers already.
    const page = shape.subscriptions?.[id >>> 10];
    if (page === undefined || page[id & 1023] !== held) return;
    page[id & 1023] = undefined;
    countSubscribedTargets(shape, -1);
  };
}

/** Lets go of the subscribers of a destroyed target, which its flag says it may have. */
export function dropTargetSubscriptions(ctx: WorldContext, target: Entity) {
  const id = getEntityId(target);
  const flags = ctx.targetFlags[id >>> 10];
  if (flags !== undefined && (flags[id & 1023] & 4) !== 0) releaseTargetSubscriptions(ctx, id, flags);
}

function releaseTargetSubscriptions(ctx: WorldContext, id: number, flags: Uint8Array) {
  flags[id & 1023] &= ~4;
  const relations = ctx.relations;
  for (let r = 0; r < relations.length; r++) {
    const shapes = relations[r].subscribedShapes;
    // A shape leaves the list with its last target, so the list is read from its end.
    for (let i = shapes.length - 1; i >= 0; i--) {
      const page = shapes[i].subscriptions![id >>> 10];
      if (page === undefined || page[id & 1023] === undefined) continue;
      page[id & 1023] = undefined;
      countSubscribedTargets(shapes[i], -1);
    }
  }
}

/**
 * Counts the targets of a shape that have a subscriber. While there is one, the shape's query
 * works out who enters and leaves it and the relation notes its pair writes.
 */
function countSubscribedTargets(shape: TargetShape, delta: number) {
  const before = shape.subscribed;
  shape.subscribed += delta;
  if ((before === 0) === (shape.subscribed === 0)) return;
  const shapes = shape.relation.subscribedShapes;
  if (before === 0) {
    watchQuery(shape.query.ctx, shape.query);
    shapes.push(shape);
  } else shapes.splice(shapes.indexOf(shape), 1);
  countSubscribedQuery(shape.query, before === 0 ? 1 : -1);
}

/** Attaches a callback to a query's enter or exit hook. */
function subscribeQuery(
  ctx: WorldContext,
  args: Query<QueryParameter[]> | QueryParameter[],
  callback: (entity: Entity) => void,
  added: boolean
): () => void {
  // A reusable query names its target once, so it has a query of its own.
  const shaped = isQuery(args) ? null : findTargetShape(ctx, args);
  if (shaped !== null) {
    const shape = shaped.shape!;
    const target = ((args as QueryParameter[])[shaped.pairIndex] as RelationPair).target as Entity;
    return subscribeHook(ctx, callback, (listener) =>
      subscribeTarget(ctx, shape, target, added, listener)
    );
  }
  const query = resolveQueryArgs(ctx, args);
  return subscribeHook(ctx, callback, (listener) => subscribeQueryInstance(query, added, listener));
}

/** Backs onEnter. Reports entities that start matching from now on. */
export function subscribeEnter(
  ctx: WorldContext,
  args: Query<QueryParameter[]> | QueryParameter[],
  callback: (entity: Entity) => void
): () => void {
  return subscribeQuery(ctx, args, callback, true);
}

/** Backs onExit. Reports entities that stop matching from now on. */
export function subscribeExit(
  ctx: WorldContext,
  args: Query<QueryParameter[]> | QueryParameter[],
  callback: (entity: Entity) => void
): () => void {
  return subscribeQuery(ctx, args, callback, false);
}

/**
 * Follow targets entering or leaving a relation filter's target query. During a batch these
 * callbacks update source membership before public query callbacks run.
 */
export function subscribeTargetQuery(
  query: QueryInstance,
  callback: (entity: Entity) => void,
  added: boolean
): () => void {
  const subscriptions = ensureQuerySubscriptions(query, added);
  const dependents = (subscriptions.dependents ??= []);
  dependents.push(callback);
  return () => {
    const i = dependents.indexOf(callback);
    if (i !== -1) dependents.splice(i, 1);
    releaseSubscriptions(query, added, subscriptions);
  };
}
