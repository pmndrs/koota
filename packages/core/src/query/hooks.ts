import { subscribeHook } from '../command/settled';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { refreshMembershipHandler } from './reconciliation';
import { isQuery } from './query';
import { ensureInlineQuery, ensureQueryInstance } from './registry';
import type {
  Query,
  QueryInstance,
  QueryListener,
  QueryParameter,
  QuerySubscriber,
  QuerySubscriptions,
} from './types';

function getQuerySubscriptions(query: QueryInstance, added: boolean): QuerySubscriptions {
  const key = added ? 'addSubscriptions' : 'removeSubscriptions';
  if (query[key]) return query[key];
  query.ctx.querySubscriberCount++;
  const subs = (query[key] = Object.assign(new Map<QuerySubscriber, QueryListener>(), {
    dependents: undefined,
    delivery: undefined,
  }));
  for (const instance of query.traitInstances) refreshMembershipHandler(query.ctx, instance);
  return subs;
}

export function listenToQuery(query: QueryInstance, added: boolean, callback: QuerySubscriber) {
  const subs = getQuerySubscriptions(query, added);
  let listener = subs.get(callback);
  if (!listener) {
    listener = { callback };
    subs.set(callback, listener);
    subs.delivery = subs.size === 1 ? listener : undefined;
  }
  return () => {
    if (subs.get(callback) !== listener) return;
    listener.callback = undefined;
    subs.delete(callback);
    subs.delivery = subs.size === 1 ? subs.values().next().value : undefined;
    releaseSubscriptions(query, added, subs);
  };
}

function releaseSubscriptions(query: QueryInstance, added: boolean, subs: QuerySubscriptions) {
  if (subs.size || subs.dependents?.length) return;
  const key = added ? 'addSubscriptions' : 'removeSubscriptions';
  if (query[key] === subs) {
    query[key] = null;
    query.ctx.querySubscriberCount--;
    for (const instance of query.traitInstances) refreshMembershipHandler(query.ctx, instance);
  }
}

export function dropQuerySubscriptions(query: QueryInstance) {
  if (query.addSubscriptions) query.ctx.querySubscriberCount--;
  if (query.removeSubscriptions) query.ctx.querySubscriberCount--;
  query.addSubscriptions = query.removeSubscriptions = null;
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
  return subscribeHook(ctx, callback, (listener) => listenToQuery(query, added, listener));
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
  const subscriptions = getQuerySubscriptions(query, added);
  const dependents = (subscriptions.dependents ??= []);
  dependents.push(callback);
  return () => {
    const i = dependents.indexOf(callback);
    if (i !== -1) dependents.splice(i, 1);
    releaseSubscriptions(query, added, subscriptions);
  };
}
