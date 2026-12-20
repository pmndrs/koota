import { SparseSet } from '@koota/collections';
import { deferCommand } from '../command/buffer';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { matchesQueryWithFilters } from './matching';
import { addEntityToQuery, removeEntityFromQuery } from './membership';
import { matchesTrackingQuery } from './tracking';
import type { QueryInputs, QueryInstance, QuerySubscription, QuerySubscriptions } from './types';

/**
 * Record the inputs of one mutation, match subjects from targets to sources, then deliver events.
 * A single-entity write supplies its root. A walk can write many entities and supplies null.
 * Inside another scope the events join the command log in call order. A caller may
 * skip the batch when no subscribed query can see its update. It asks the narrowest owner whose
 * count covers every query the update reaches, a query, a trait instance or the world.
 */
export function batchQueryUpdates<Root extends Entity | null, Args extends unknown[]>(
  ctx: WorldContext,
  root: Root,
  update: (ctx: WorldContext, root: Root, ...args: Args) => void,
  ...args: Args
): void;
// The inputs of an update ride in five slots, so a batch makes no list of them.
export function batchQueryUpdates(
  ctx: WorldContext,
  root: Entity | null,
  update: (ctx: WorldContext, root: any, a: any, b: any, c: any, d: any, e: any) => void,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown,
  e?: unknown
) {
  if (ctx.queryRoot !== undefined || !ctx.subscribedQueryCount) {
    return update(ctx, root, a, b, c, d, e);
  }
  const pending = ctx.pendingQueries;
  const start = ctx.queryEventCount;
  ctx.queryRoot = root;
  try {
    update(ctx, root, a, b, c, d, e);
    while (pending.length) {
      // Dependents have greater depth, so this query stays last until it finishes.
      const inputs = pending[pending.length - 1];
      const { dense, length } = inputs.subjects!;
      for (let i = 0; i < length; i++) {
        const entity = dense[i] as Entity;
        recheckQuery(inputs.query, entity, inputs.tracked?.has(entity) === true);
      }
      clearInputs(pending.pop()!);
    }
  } catch (error) {
    while (pending.length) clearInputs(pending.pop()!);
    // The events of an update that failed are not reported.
    const events = ctx.queryEvents;
    while (ctx.queryEventCount > start) events[--ctx.queryEventCount] = undefined;
    throw error;
  } finally {
    ctx.queryRoot = undefined;
  }
  if (ctx.queryEventCount !== start) publishQueryEvents(ctx, start);
}

function clearInputs(inputs: QueryInputs) {
  inputs.subjects!.clear();
  inputs.tracked?.clear();
}

/** Mark a subject once, however many inputs changed. Tracking hits are recorded by their input. */
export function queueQueryRecheck(
  ctx: WorldContext,
  inputs: QueryInputs,
  entity: Entity,
  tracked = false
) {
  if (ctx.queryRoot === undefined) return recheckQuery(inputs.query, entity, tracked);
  const subjects = (inputs.subjects ??= new SparseSet());
  if (!subjects.length) {
    const pending = ctx.pendingQueries;
    let i = pending.length;
    // Queries of one depth are checked in the order their inputs changed. The ones that wait
    // behind this one move up a place as they are passed, which makes no list as a splice would.
    while (i > 0 && pending[i - 1].depth <= inputs.depth) {
      pending[i] = pending[i - 1];
      i--;
    }
    pending[i] = inputs;
  }
  subjects.add(entity);
  if (tracked) (inputs.tracked ??= new SparseSet()).add(entity);
}

/** Rechecking membership only repeats an entry when a tracking term received a new event. */
export function recheckQuery(query: QueryInstance, entity: Entity, tracked: boolean) {
  const ctx = query.ctx;
  const match = query.isTracking
    ? matchesTrackingQuery(ctx, query, entity)
    : matchesQueryWithFilters(ctx, query, entity);
  if (!match) removeEntityFromQuery(query, entity);
  else if (!query.isTracking || tracked || !query.entities.has(entity))
    addEntityToQuery(query, entity);
}

export function notifyQuerySubscribers(query: QueryInstance, entity: Entity, added: boolean) {
  const subs = (added ? query.addSubscriptions : query.removeSubscriptions)!;
  const deps = subs.dependents;
  if (deps?.length === 1 && !subs.size) deps[0](entity);
  else if (deps?.length) batchQueryUpdates(query.ctx, entity, propagate, subs);
  else if (subs.size) queueQueryEvent(query.ctx, subs, entity);
}

function propagate(ctx: WorldContext, entity: Entity, subs: QuerySubscriptions) {
  for (const dependent of subs.dependents!) dependent(entity);
  if (subs.size) queueQueryEvent(ctx, subs, entity);
}

/** Whether one event of an update is told before another. Exits come first, then callbacks in the order they attached. */
function comesBefore(a: QuerySubscription, b: QuerySubscription): boolean {
  return a.added === b.added ? a.order < b.order : b.added;
}

/** Subscriptions are told in their order. One list serves every event until they change. */
function orderSubscriptions(subs: QuerySubscriptions): QuerySubscription[] {
  return Array.from(subs.values()).sort((a, b) => a.order - b.order);
}

/* A batch waits for all its queries to reconcile. A nested write waits for its turn in the log. */
function queueQueryEvent(ctx: WorldContext, subs: QuerySubscriptions, entity: Entity) {
  const one = subs.delivery;
  if (one !== undefined) {
    if (ctx.queryRoot === undefined) {
      deliverQueryEvent(ctx, one, entity);
      return;
    }
    const events = ctx.queryEvents;
    const count = ctx.queryEventCount;
    events[count] = one;
    events[count + 1] = entity;
    ctx.queryEventCount = count + 2;
    return;
  }
  queueOrderedEvents(ctx, (subs.ordered ??= orderSubscriptions(subs)), entity);
}

/** A query with several subscriptions tells each in its order. */
function queueOrderedEvents(ctx: WorldContext, subscriptions: QuerySubscription[], entity: Entity) {
  if (ctx.queryRoot === undefined) {
    for (let i = 0; i < subscriptions.length; i++) deliverQueryEvent(ctx, subscriptions[i], entity);
    return;
  }
  const events = ctx.queryEvents;
  let count = ctx.queryEventCount;
  for (let i = 0; i < subscriptions.length; i++) {
    events[count++] = subscriptions[i];
    events[count++] = entity;
  }
  ctx.queryEventCount = count;
}

function deliverQueryEvent(ctx: WorldContext, subscription: QuerySubscription, entity: Entity) {
  if (ctx.deferDepth < 2) subscription.callback?.(entity);
  else deferCommand(ctx, applyQueryEvent, ctx.worldEntity!, subscription, entity);
}

function applyQueryEvent(
  _ctx: WorldContext,
  _world: Entity,
  subscription: QuerySubscription,
  entity: Entity
) {
  subscription.callback?.(entity);
}

/**
 * The events of one update are told in the order of their callbacks, whatever order the queries
 * were reconciled in. A callback keeps the order its own events came in.
 */
function orderQueryEvents(events: unknown[], start: number, end: number) {
  for (let i = start + 2; i < end; i += 2) {
    const subscription = events[i] as QuerySubscription;
    const entity = events[i + 1];
    let at = i;
    while (at > start && comesBefore(subscription, events[at - 2] as QuerySubscription)) {
      events[at] = events[at - 2];
      events[at + 1] = events[at - 1];
      at -= 2;
    }
    events[at] = subscription;
    events[at + 1] = entity;
  }
}

function publishQueryEvents(ctx: WorldContext, start: number) {
  const events = ctx.queryEvents;
  const end = ctx.queryEventCount;
  if (end - start > 2) orderQueryEvents(events, start, end);
  let failure: { error: unknown } | undefined;
  for (let i = start; i < end; i += 2) {
    try {
      deliverQueryEvent(ctx, events[i] as QuerySubscription, events[i + 1] as Entity);
    } catch (error) {
      failure ??= { error };
    }
    events[i] = events[i + 1] = undefined;
  }
  ctx.queryEventCount = start;
  if (failure) throw failure.error;
}

/** Forget the waiting events. A reset uses this, since their entities and subscriptions are gone. */
export function dropQueryEvents(ctx: WorldContext) {
  ctx.queryEvents.length = 0;
  ctx.queryEventCount = 0;
}
