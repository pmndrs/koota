import type { WorldContext } from '../world/types';
import type { AddBatch, HeldCall, TraitInstance } from './types';

export function createAddBatch(): AddBatch {
  return { gained: [], gainedCount: 0, updates: [], updateCount: 0, hooks: [], hookCount: 0 };
}

/** Hold the one call that reconciles the queries of a pair, an identifier or a machine. */
export function holdQueryUpdate(
  ctx: WorldContext,
  call: HeldCall,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown
) {
  const batch = ctx.addBatch;
  batch.updateCount = pushCall(batch.updates, batch.updateCount, call, a, b, c, d, undefined);
}

/** Hold a hook that is not the add of a trait, such as a transition or a replaced target. */
export function holdHook(
  ctx: WorldContext,
  call: HeldCall,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown,
  e?: unknown
) {
  const batch = ctx.addBatch;
  batch.hookCount = pushCall(batch.hooks, batch.hookCount, call, a, b, c, d, e);
}

function pushCall(
  calls: unknown[],
  count: number,
  call: HeldCall,
  a: unknown,
  b: unknown,
  c: unknown,
  d: unknown,
  e: unknown
) {
  calls[count] = call;
  calls[count + 1] = a;
  calls[count + 2] = b;
  calls[count + 3] = c;
  calls[count + 4] = d;
  calls[count + 5] = e;
  return count + 6;
}

/** The add hooks of a trait or pair, held only when the trait has a subscriber to call. */
export function holdTraitAdded(
  ctx: WorldContext,
  data: TraitInstance,
  target: string | number | undefined
) {
  if (data.addSubscriptions.count !== 0 || data.changeSubscriptions.count !== 0) {
    const batch = ctx.addBatch;
    const count = batch.hookCount;
    batch.hooks[count] = data;
    batch.hooks[count + 1] = target;
    batch.hookCount = count + 6;
  }
}
