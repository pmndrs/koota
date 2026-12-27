import type { WorldContext } from '../world/types';

/**
 * Backs world.whenSettled. The function it returns is its own listener, so a hook stores it as
 * it stores any callback. Called while the world applies changes it joins the queue once for
 * the pass, however many times it is called, and the settle loop then calls it with the world
 * to run the update. Called at any other time it runs the update at once.
 */
export function createSettledCallback(ctx: WorldContext, update: () => void): () => void {
  // The pass it is queued in, or -1.
  let pass = -1;
  const callback = (caller?: unknown) => {
    if (caller !== ctx && ctx.deferDepth !== 0) {
      if (pass === ctx.settledPass) return;
      pass = ctx.settledPass;
      ctx.settledQueue[ctx.settledCount++] = callback;
      ctx.unsettled = true;
      return;
    }
    pass = -1;
    update();
  };
  return callback;
}

/**
 * Whether any listener in the list still has to be told. A queued callback runs once the world
 * settles whether it is told again or not.
 */
export function needsNotification(ctx: WorldContext, listeners: Iterable<object>): boolean {
  for (const listener of listeners) {
    let index = ctx.settledCount - 1;
    while (index >= 0 && ctx.settledQueue[index] !== listener) index--;
    if (index < 0) return true;
  }
  return false;
}
