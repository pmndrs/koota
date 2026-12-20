import type { WorldContext } from '../world/types';
import type { SettledCallback } from './types';

const $whenSettled = Symbol.for('koota.whenSettled');
const settledListeners = new WeakMap<object, { settled: SettledCallback; version: number }>();

/** Whether any listener in the list still needs a notification in the current round. */
export function needsNotification(listeners: Iterable<object>): boolean {
  for (const listener of listeners) {
    const entry = settledListeners.get(listener);
    if (entry === undefined || entry.version !== entry.settled.version) return true;
  }
  return false;
}

/** Whether a stored listener stands in for a callback wrapped by whenSettled. */
export function isSettledListener(listener: object): boolean {
  return settledListeners.has(listener);
}

/**
 * Wrap a hook callback to read the world once its pending structural changes have applied.
 * Reuse the same wrapper across subscriptions to coalesce their notifications per world.
 */
export function whenSettled(update: () => void): () => void {
  const callback = () => update();
  callback[$whenSettled] = update;
  return callback;
}

/** A settled callback already gets a distinct listener per subscription and shares one delivery. */
export function independentListener<Args extends unknown[]>(callback: (...args: Args) => void) {
  return $whenSettled in callback ? callback : (...args: Args) => callback(...args);
}

/**
 * The listener that stands in for a callback wrapped by whenSettled, or undefined for any other
 * callback. Called inside a defer scope it queues the callback once for the world, however many
 * times it is called, and outside one it calls it at once.
 */
export function createSettledListener(ctx: WorldContext, callback: object): (() => void) | undefined {
  if (!($whenSettled in callback)) return undefined;
  const update = callback[$whenSettled] as () => void;
  const callbacks = (ctx.settledCallbacks ??= new WeakMap());
  let settled = callbacks.get(callback as () => void);
  if (settled === undefined) {
    settled = { update, version: 0, pending: 0, round: -1 };
    callbacks.set(callback as () => void, settled);
  }
  // Each listener can contribute and withdraw one notification per delivery.
  const entry = { settled, version: -1 };
  const listener = () => {
    if (ctx.deferDepth === 0) return update();
    if (entry.version === settled.version) return;
    entry.version = settled.version;
    if (settled.pending++ === 0 && settled.round !== ctx.settledRound) {
      settled.round = ctx.settledRound;
      ctx.settledQueue[ctx.settledCount++] = settled;
      ctx.unsettled = true;
    }
  };
  settledListeners.set(listener, entry);
  return listener;
}

/** Takes back the notification a listener has pending, as its subscription ends. */
export function withdrawSettledListener(listener: () => void) {
  const entry = settledListeners.get(listener)!;
  if (entry.version === entry.settled.version) {
    entry.settled.pending--;
    entry.version = -1;
  }
}

/** Release the slot before calling user code so the callback can queue another round. */
export function takeSettledCallback(
  queue: (SettledCallback | undefined)[],
  index: number,
  round: number
) {
  const callback = queue[index]!;
  queue[index] = undefined;
  if (callback.round !== round) return;
  const update = callback.pending > 0 ? callback.update : undefined;
  callback.round = -1;
  callback.pending = 0;
  callback.version++;
  return update;
}
