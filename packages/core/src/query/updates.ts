import { SparseSet } from '@koota/collections';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { recheckQuery } from './reconciliation';
import type { QueryInputs, QueryInstance, QueryListener, QuerySubscriptions } from './types';

/**
 * Record the inputs of one mutation, match subjects from targets to sources, then deliver events.
 * A single-entity write supplies its root. A walk can write many entities and supplies null.
 */
export function batchQueryUpdates<Root extends Entity | null, Args extends unknown[]>(
  ctx: WorldContext,
  root: Root,
  update: (ctx: WorldContext, root: Root, ...args: Args) => void,
  ...args: Args
) {
  if (ctx.queryRoot !== undefined || !ctx.querySubscriberCount) return update(ctx, root, ...args);
  const pending = ctx.pendingQueries;
  const start = ctx.queryEvents.count;
  ctx.queryRoot = root;
  try {
    update(ctx, root, ...args);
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
    discardEvents(ctx, start);
    throw error;
  } finally {
    ctx.queryRoot = undefined;
  }
  publishQueryEvents(ctx);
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
    // Queries of one depth are checked in the order their inputs changed.
    while (i > 0 && pending[i - 1].depth <= inputs.depth) i--;
    if (i === pending.length) pending.push(inputs);
    else pending.splice(i, 0, inputs);
  }
  subjects.add(entity);
  if (tracked) (inputs.tracked ??= new SparseSet()).add(entity);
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

/** Share one snapshot across events until the registrations change. Removed listeners cancel in place. */
function snapshotListeners(subs: QuerySubscriptions): QueryListener {
  const listeners = Array.from(subs.values());
  return {
    callback(entity) {
      for (let i = 0; i < listeners.length; i++) listeners[i].callback?.(entity);
    },
  };
}

function queueQueryEvent(ctx: WorldContext, subs: QuerySubscriptions, entity: Entity) {
  const listener = (subs.delivery ??= snapshotListeners(subs));
  const events = ctx.queryEvents;
  if (ctx.queryRoot === undefined && !events.publishing) {
    events.publishing = true;
    try {
      listener.callback!(entity);
    } catch (error) {
      discardEvents(ctx, 0);
      throw error;
    } finally {
      events.publishing = false;
    }
    if (events.count) publishQueryEvents(ctx);
    return;
  }
  const i = events.count++;
  events.listeners[i] = listener;
  events.entities[i] = entity;
}

function discardEvents(ctx: WorldContext, start: number) {
  const events = ctx.queryEvents;
  while (events.count > start) events.listeners[--events.count] = undefined;
}

/** A nested write settles immediately and appends its events behind those already being delivered. */
function publishQueryEvents(ctx: WorldContext) {
  const events = ctx.queryEvents;
  if (events.publishing || !events.count) return;
  events.publishing = true;
  try {
    for (let i = 0; i < events.count; i++) {
      const listener = events.listeners[i]!;
      events.listeners[i] = undefined;
      listener.callback?.(events.entities[i]);
    }
    events.count = 0;
  } finally {
    if (events.count) discardEvents(ctx, 0);
    events.publishing = false;
  }
}
