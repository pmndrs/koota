import type { WorldContext } from '../world/types';
import type { SettledCallback } from './types';

const $whenSettled = Symbol.for('koota.whenSettled');
const $records = Symbol('records');
const $settled = Symbol('settled');
const $version = Symbol('version');

/**
 * What whenSettled returns. It keeps one record for each world it is subscribed in, so the
 * subscriptions it has there share one delivery and another world has its own.
 */
type SettledWrapper = (() => void) & {
  [$whenSettled]: () => void;
  [$records]: SettledCallback | undefined;
};

/**
 * The listener of one subscription. Its state is on the function itself, so whoever holds the
 * listener can ask about it and the function needs no scope of its own. The version is that of
 * the delivery it has a notification in, or -1.
 */
type SettledListener = (() => void) & {
  [$settled]: SettledCallback | undefined;
  [$version]: number;
};

/** Whether any listener in the list still needs a notification in the current round. */
export function needsNotification(listeners: Iterable<object>): boolean {
  for (const listener of listeners) {
    const { [$settled]: settled, [$version]: version } = listener as Partial<SettledListener>;
    if (settled === undefined || settled.version !== version) return true;
  }
  return false;
}

/**
 * Wrap a hook callback to read the world once its pending structural changes have applied.
 * Reuse the same wrapper across subscriptions to coalesce their notifications per world.
 */
export function whenSettled(update: () => void): () => void {
  const callback = (() => update()) as SettledWrapper;
  callback[$whenSettled] = update;
  callback[$records] = undefined;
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
  const settled = ensureSettledCallback(ctx, callback as SettledWrapper);
  settled.subscriptions++;
  const listener = createListenerFunction();
  listener[$settled] = settled;
  listener[$version] = -1;
  return listener;
}

/** Each listener can contribute and withdraw one notification per delivery. */
function createListenerFunction() {
  return function listener() {
    const self = listener as SettledListener;
    const settled = self[$settled];
    // An ended subscription has let go of its record.
    if (settled === undefined) return;
    const ctx = settled.ctx;
    if (ctx.deferDepth === 0) return settled.update();
    if (self[$version] === settled.version) return;
    self[$version] = settled.version;
    if (settled.pending++ === 0 && settled.round !== ctx.settledRound) {
      settled.round = ctx.settledRound;
      ctx.settledQueue[ctx.settledCount++] = settled;
      ctx.unsettled = true;
    }
  } as SettledListener;
}

/** The record of a wrapper in a world, which its first subscription there makes. */
function ensureSettledCallback(ctx: WorldContext, wrapper: SettledWrapper): SettledCallback {
  for (let settled = wrapper[$records]; settled !== undefined; settled = settled.next) {
    if (settled.ctx === ctx) return settled;
    // A destroyed world ended its subscriptions without a call to their unsubscribe functions.
    if (settled.ctx.destroyed) dropSettledCallback(wrapper, settled);
  }
  return (wrapper[$records] = {
    ctx,
    update: wrapper[$whenSettled],
    version: 0,
    pending: 0,
    round: -1,
    subscriptions: 0,
    next: wrapper[$records],
  });
}

/** Takes a record out of its wrapper's list. The record keeps its link for a walk that stands on it. */
function dropSettledCallback(wrapper: SettledWrapper, settled: SettledCallback) {
  if (wrapper[$records] === settled) wrapper[$records] = settled.next;
  for (let record = wrapper[$records]; record !== undefined; record = record.next) {
    if (record.next === settled) record.next = settled.next;
  }
}

/**
 * Ends the subscription of a listener, once. The listener lets go of its record and takes back
 * the notification it has pending, and the wrapper lets go of a record with no subscription left.
 */
export function endSettledListener(callback: object, listener: () => void) {
  const self = listener as SettledListener;
  const settled = self[$settled];
  if (settled === undefined) return;
  self[$settled] = undefined;
  if (self[$version] === settled.version) settled.pending--;
  if (--settled.subscriptions === 0) dropSettledCallback(callback as SettledWrapper, settled);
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
