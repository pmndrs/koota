import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import type { AddBatch, HeldCall, TraitInstance } from './types';

export function createAddBatch(): AddBatch {
  return {
    gained: [],
    gainedCount: 0,
    flipped: [],
    flippedCount: 0,
    updates: [],
    updateCount: 0,
    hooks: [],
    hookCount: 0,
    traits: undefined,
    values: undefined,
  };
}

/**
 * Starts a borrowed list with its first entry. A list comes back one entry long, since one that
 * is emptied gives up its room, so the entry takes that place and the rest are pushed after it.
 */
export function startList<T>(list: T[] | undefined, first: T): T[] {
  const started = list ?? [];
  started[0] = first;
  return started;
}

/**
 * Hands the lists of an add back, cut to one entry by popping, which is cheaper than setting a
 * length. The values are let go and the traits stay with the world.
 */
export function returnLists(batch: AddBatch, traits: TraitInstance[], values: unknown[]) {
  while (traits.length > 1) {
    traits.pop();
    values.pop();
  }
  values[0] = undefined;
  batch.traits = traits;
  batch.values = values;
}

/** Hands back a borrowed list of traits that came with no values, as a removal or a placement has. */
export function returnTraitList(batch: AddBatch, traits: TraitInstance[]) {
  while (traits.length > 1) traits.pop();
  batch.traits = traits;
}

/** Hold the one call that reconciles the queries of a pair, an identifier or a machine. */
export function holdQueryUpdate(
  batch: AddBatch,
  call: HeldCall,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown
) {
  batch.updateCount = pushCall(batch.updates, batch.updateCount, call, a, b, c, d, undefined);
}

/** Hold a hook that is not the add of a trait, such as a transition or a replaced target. */
export function holdHook(
  batch: AddBatch,
  call: HeldCall,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown,
  e?: unknown
) {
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
  batch: AddBatch,
  data: TraitInstance,
  target: string | number | undefined
) {
  if (data.addHook.count !== 0 || data.changeHook.count !== 0) {
    const count = batch.hookCount;
    batch.hooks[count] = data;
    batch.hooks[count + 1] = target;
    batch.hookCount = count + 6;
  }
}

/**
 * The reconcile phase of a write, the call that brings its queries up to date. Part of a batch, it
 * waits until every write of the batch is in place. A write on its own reconciles now.
 */
/** @inline */
export function reconcileWrite(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch | undefined,
  call: (ctx: WorldContext, entity: Entity, a: any, b: any, c: any, d: any) => void,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown
) {
  if (batch === undefined) call(ctx, entity, a, b, c, d);
  else holdQueryUpdate(batch, call, a, b, c, d);
}

/**
 * The notify phase of a write, for a hook that is not the add of a trait. Part of a batch, it
 * waits its turn behind the hooks of the writes before it. A write on its own notifies now.
 */
/** @inline */
export function notifyWrite(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch | undefined,
  call: HeldCall,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown,
  e?: unknown
) {
  if (batch === undefined) call(ctx, entity, a, b, c, d, e);
  else holdHook(batch, call, a, b, c, d, e);
}
