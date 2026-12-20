import { subscribeHook } from '../hook/hook';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { $internal } from '../internal';
import { getTraitInstance } from '../trait/registry';
import { isQuery } from './query';
import { ensureInlineQuery, ensureQueryInstance, watchQuery } from './registry';
import type {
  Query,
  QueryInstance,
  QueryParameter,
  QuerySubscriber,
  QuerySubscription,
  QuerySubscriptions,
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

function ensureQuerySubscriptions(query: QueryInstance, added: boolean): QuerySubscriptions {
  const key = added ? 'addSubscriptions' : 'removeSubscriptions';
  if (query[key]) return query[key];
  // A query without a list starts to work out who enters and leaves it.
  watchQuery(query.ctx, query);
  const subs = (query[key] = Object.assign(new Map<QuerySubscriber, QuerySubscription>(), {
    query,
    dependents: undefined,
    delivery: undefined,
    ordered: undefined,
  }));
  if (!(added ? query.removeSubscriptions : query.addSubscriptions)) countSubscribedQuery(query, 1);
  return subs;
}

/** Counts every callback attached to a query, in any world, so each knows its place. */
let attached = 0;

/** Attaches a callback to the enter or exit hook of a query instance. */
export function subscribeQueryInstance(
  query: QueryInstance,
  added: boolean,
  callback: QuerySubscriber
) {
  const subs = ensureQuerySubscriptions(query, added);
  let subscription = subs.get(callback);
  if (!subscription) {
    subscription = { callback, order: attached++, added };
    subs.set(callback, subscription);
    subs.delivery = subs.size === 1 ? subscription : undefined;
    subs.ordered = undefined;
  }
  return () => {
    if (subs.get(callback) !== subscription) return;
    subscription.callback = undefined;
    subs.delete(callback);
    subs.delivery = subs.size === 1 ? subs.values().next().value : undefined;
    subs.ordered = undefined;
    releaseSubscriptions(subs.query, added, subs);
  };
}

/**
 * Hands a query the subscriptions another instance of the same query had. A load makes every
 * query anew, and the callbacks attached before it keep their places and their unsubscribers.
 */
export function adoptQuerySubscriptions(
  query: QueryInstance,
  added: boolean,
  subs: QuerySubscriptions
) {
  const key = added ? 'addSubscriptions' : 'removeSubscriptions';
  watchQuery(query.ctx, query);
  const counted = query.addSubscriptions !== null || query.removeSubscriptions !== null;
  subs.query = query;
  subs.dependents = query[key]?.dependents;
  subs.ordered = undefined;
  query[key] = subs;
  if (!counted) countSubscribedQuery(query, 1);
}

function releaseSubscriptions(query: QueryInstance, added: boolean, subs: QuerySubscriptions) {
  if (subs.size || subs.dependents?.length) return;
  const key = added ? 'addSubscriptions' : 'removeSubscriptions';
  if (query[key] === subs) {
    query[key] = null;
    if (!query.addSubscriptions && !query.removeSubscriptions) countSubscribedQuery(query, -1);
  }
}

export function dropQuerySubscriptions(query: QueryInstance) {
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

/** Attaches a callback to a query's enter or exit hook. */
function subscribeQuery(
  ctx: WorldContext,
  args: Query<QueryParameter[]> | QueryParameter[],
  callback: (entity: Entity) => void,
  added: boolean
): () => void {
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
