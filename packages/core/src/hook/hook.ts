import { createSettledListener, withdrawSettledListener } from '../command/settled';
import { isEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity, EntityIndex } from '../entity/types';
import type { WorldContext } from '../world/types';
import type { Hook, Slot, Subscriber } from './types';

/**
 * Advances whenever a hook gains or loses a subscriber, in any world. A domain that adds another
 * kind of listener, such as a query on a trait, advances it as well. A cache of whether anything
 * listens compares one number to know it still holds.
 */
export const listeners = { revision: 0 };

export function createHook(): Hook {
  return { all: new Set(), only: null, byEntity: [], count: 0, entityCount: 0 };
}

/** @inline @pure */
export function hasSubscribers(hook: Hook): boolean {
  return hook.count !== 0;
}

/** Registers a world subscriber and returns the function that removes it. */
export function subscribeAll(hook: Hook, callback: Subscriber<any>): () => void {
  if (!hook.all.has(callback)) {
    hook.all.add(callback);
    hook.only = loneSubscriber(hook.all);
    hook.count++;
    listeners.revision++;
  }
  return () => {
    if (hook.all.delete(callback)) {
      hook.only = loneSubscriber(hook.all);
      hook.count--;
      listeners.revision++;
    }
  };
}

function loneSubscriber(subscribers: Set<Subscriber<any>>): Subscriber<any> | null {
  return subscribers.size === 1 ? subscribers.values().next().value! : null;
}

/**
 * Registers a subscriber for one entity. The index is the world's own, which tells the returned
 * function whether the entity still lives.
 */
export function subscribeEntity(
  hook: Hook,
  index: EntityIndex,
  entity: Entity,
  callback: Subscriber<any>
): () => void {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const offset = eid & 1023;

  let page = hook.byEntity[pageId];
  if (!page) page = hook.byEntity[pageId] = [];

  const slot = page[offset];
  if (slot === undefined) {
    page[offset] = callback;
    hook.entityCount++;
    hook.count++;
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
    if (!isEntityAllocated(index, entity)) return;
    const current = page[offset];
    if (current === undefined) return;
    if (current === callback) {
      page[offset] = undefined;
      hook.entityCount--;
      hook.count--;
      listeners.revision++;
    } else if (typeof current !== 'function' && current.delete(callback) && current.size === 0) {
      page[offset] = undefined;
      hook.entityCount--;
      hook.count--;
      listeners.revision++;
    }
  };
}

/** Drop every entity subscriber for an entity so a recycled id never inherits them. */
export function unsubscribeEntity(hook: Hook, entity: Entity) {
  if (hook.entityCount === 0) return;
  const eid = getEntityId(entity);
  const page = hook.byEntity[eid >>> 10];
  if (!page) return;
  const slot = page[eid & 1023];
  if (slot === undefined) return;
  page[eid & 1023] = undefined;
  hook.entityCount--;
  hook.count--;
  listeners.revision++;
}

/**
 * Invoke world subscribers then entity subscribers. The entity slot is read
 * after the world subscribers run so one of them can unsubscribe it. Plain
 * traits call with the entity alone so callbacks keep their one argument arity.
 */
/** @inline */
export function emit(hook: Hook, entity: Entity, target?: string | number) {
  if (hasSubscribers(hook)) emitSubscribers(hook, entity, target);
}

/**
 * Exported so the inline guard in emit can expand in other modules. Callers hold a defer scope,
 * the operation's own for add, remove and destroy hooks and one opened around change hooks, so
 * structural changes a hook makes apply once the operation that reached it ends.
 */
export function emitSubscribers(hook: Hook, entity: Entity, target?: string | number) {
  if (target !== undefined) return emitTargetSubscribers(hook, entity, target);
  const only = hook.only;
  if (only !== null) {
    only(entity);
    // A subscriber that came or went during the call leaves the others to the set.
    if (hook.only !== only) emitOthers(hook.all, only, entity);
  } else if (hook.all.size !== 0) emitEach(hook.all, entity);
  const slot = getSlot(hook, entity);
  if (slot === undefined) return;
  if (typeof slot === 'function') slot(entity);
  else emitEach(slot, entity);
}

/** A loop over a set carries the iterator protocol, so each one is a function of its own. */
function emitEach(subscribers: Set<Subscriber<any>>, entity: Entity) {
  for (const sub of subscribers) sub(entity);
}

/** The world subscribers but the one already called, with the arguments it was called with. */
function emitOthers(
  subscribers: Set<Subscriber<any>>,
  called: Subscriber<any>,
  entity: Entity,
  target?: string | number
) {
  for (const sub of subscribers) {
    if (sub === called) continue;
    if (target === undefined) sub(entity);
    else sub(entity, target);
  }
}

function emitTargetSubscribers(hook: Hook, entity: Entity, target: string | number) {
  const only = hook.only;
  if (only !== null) {
    only(entity, target);
    if (hook.only !== only) emitOthers(hook.all, only, entity, target);
  } else if (hook.all.size !== 0) for (const sub of hook.all) sub(entity, target);
  const slot = getSlot(hook, entity);
  if (slot === undefined) return;
  if (typeof slot === 'function') slot(entity, target);
  else for (const sub of slot) sub(entity, target);
}

/** A destroy made by a subscriber is deferred, so the entity still owns its slot here. */
/** @inline @pure */
function getSlot(hook: Hook, entity: Entity): Slot | undefined {
  if (hook.entityCount === 0) return undefined;
  const eid = getEntityId(entity);
  const page = hook.byEntity[eid >>> 10];
  return page && page[eid & 1023];
}

/**
 * Attaches a callback through the function that stores it. A callback wrapped by whenSettled is
 * stored as its settled listener, so it waits for the world to settle. Any other is stored as it
 * is and keeps its direct dispatch and arguments.
 */
export function subscribeHook<Args extends unknown[]>(
  ctx: WorldContext,
  callback: (...args: Args) => void,
  subscribe: (listener: (...args: Args) => void) => () => void
): () => void {
  const listener = createSettledListener(ctx, callback);
  if (listener === undefined) return subscribe(callback);
  const unsubscribe = subscribe(listener);
  return () => {
    unsubscribe();
    withdrawSettledListener(listener);
  };
}

/** Attaches a callback to a hook kept as a plain set. */
export function subscribeSet<Args extends unknown[]>(
  ctx: WorldContext,
  subscriptions: Set<(...args: Args) => void>,
  callback: (...args: Args) => void
) {
  return subscribeHook(ctx, callback, (listener) => {
    subscriptions.add(listener);
    return () => subscriptions.delete(listener);
  });
}
