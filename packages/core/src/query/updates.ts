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
        recheckQuery(inputs.query, dense[i] as Entity, inputs.tracked?.[i] === true);
      }
      pending.pop();
      inputs.subjects!.clear();
    }
  } catch (error) {
    while (pending.length) pending.pop()!.subjects!.clear();
    dropPairNotes(ctx);
    // The events of an update that failed are not reported.
    const events = ctx.queryEvents;
    while (ctx.queryEventCount > start) events[--ctx.queryEventCount] = undefined;
    throw error;
  } finally {
    ctx.queryRoot = undefined;
  }
  if (ctx.queryEventCount !== start) publishQueryEvents(ctx, start);
}

/** Forgets the pair notes of a write and the shapes it had yet to tell. */
export function dropPairNotes(ctx: WorldContext) {
  const { pendingShapes, pairNotes } = ctx;
  while (pendingShapes.length !== 0) pendingShapes.pop();
  while (pairNotes.length !== 0) pairNotes.pop();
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
  const index = subjects.length;
  if (index === 0) {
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
  // A new subject overwrites its slot. Later inputs can only promote it to a tracked event.
  if (inputs.tracked !== undefined) {
    if (subjects.length !== index) inputs.tracked[index] = tracked;
    else if (tracked) inputs.tracked[subjects.getIndex(entity)] = true;
  }
}

/** Rechecking membership only repeats an entry when a tracking term received a new event. */
export function recheckQuery(query: QueryInstance, entity: Entity, tracked: boolean) {
  const ctx = query.ctx;
  const match = query.isTracking
    ? matchesTrackingQuery(ctx, query, entity)
    : matchesQueryWithFilters(ctx, query, entity);
  if (match) addEntityToQuery(query, entity, tracked);
  else removeEntityFromQuery(query, entity);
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

/** Share one snapshot across events until the subscriptions change. Removed ones cancel in place. */
function snapshotSubscriptions(subs: QuerySubscriptions): QuerySubscription {
  const snapshot = Array.from(subs.values());
  return {
    callback(entity) {
      for (let i = 0; i < snapshot.length; i++) snapshot[i].callback?.(entity);
    },
  };
}

/* A batch waits for all its queries to reconcile. A nested write waits for its turn in the log. */
export function queueQueryEvent(ctx: WorldContext, subs: QuerySubscriptions, entity: Entity) {
  const subscription = (subs.delivery ??= snapshotSubscriptions(subs));
  if (ctx.queryRoot === undefined) {
    deliverQueryEvent(ctx, subscription, entity);
    return;
  }
  const events = ctx.queryEvents;
  const count = ctx.queryEventCount;
  events[count] = subscription;
  events[count + 1] = entity;
  ctx.queryEventCount = count + 2;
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

function publishQueryEvents(ctx: WorldContext, start: number) {
  const events = ctx.queryEvents;
  const end = ctx.queryEventCount;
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
