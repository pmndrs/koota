import type { Entity } from '../entity/types';
import { reconcileGainedTraits } from '../query/reconciliation';
import { batchQueryUpdates } from '../query/updates';
import type { WorldContext } from '../world/types';
import { emitTraitAdded } from './hooks';
import type { TraitInstance } from './types';

/** Work held for later. It takes the world and the entity ahead of its own inputs. */
type HeldCall = (ctx: WorldContext, entity: Entity, a: any, b: any, c: any, d: any, e: any) => void;

/**
 * What a multi-trait add owes once every trait is in place. The adds of a world share these as
 * stacks. An add publishes what it pushed and pops it, so a spawn made inside a hook nests above
 * the add that is still publishing.
 */
export type AddBatch = {
  /** The plain traits gained that a query reads. They settle together. */
  gained: TraitInstance[];
  gainedCount: number;
  /** The query updates of pairs, identifiers and machines, six slots each. A call, then its inputs. */
  updates: unknown[];
  updateCount: number;
  /** Hooks in argument order, six slots each. An added trait with its target, or a call. */
  hooks: unknown[];
  hookCount: number;
};

export function createAddBatch(): AddBatch {
  return { gained: [], gainedCount: 0, updates: [], updateCount: 0, hooks: [], hookCount: 0 };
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

function runHeldCalls(
  ctx: WorldContext,
  entity: Entity,
  calls: unknown[],
  start: number,
  end: number
) {
  for (let i = start; i < end; i += 6) {
    const call = calls[i];
    if (typeof call !== 'function') {
      emitTraitAdded(entity, call as TraitInstance, calls[i + 1] as string | number);
    } else {
      call(ctx, entity, calls[i + 1], calls[i + 2], calls[i + 3], calls[i + 4], calls[i + 5]);
    }
  }
}

/** Settle queries, then deliver hooks in argument order. A hook that throws ends the delivery. */
export function publishAddBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  gainedStart: number,
  updateStart: number,
  hookStart: number
) {
  try {
    if (batch.gainedCount !== gainedStart || batch.updateCount !== updateStart) {
      if (ctx.subscribedQueryCount) {
        batchQueryUpdates(ctx, entity, settleQueries, batch, gainedStart, updateStart);
      } else settleQueries(ctx, entity, batch, gainedStart, updateStart);
    }
    runHeldCalls(ctx, entity, batch.hooks, hookStart, batch.hookCount);
  } finally {
    batch.gainedCount = gainedStart;
    batch.updateCount = updateStart;
    batch.hookCount = hookStart;
  }
}

/** Membership is final here, so nothing can match a query that the whole add does not. */
function settleQueries(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  gainedStart: number,
  updateStart: number
) {
  runHeldCalls(ctx, entity, batch.updates, updateStart, batch.updateCount);
  const gained = batch.gained;
  const gainedEnd = batch.gainedCount;
  // One trait has no query to share, so it settles as a single add does.
  if (gainedEnd - gainedStart === 1) {
    gained[gainedStart].reconcileMembership!(ctx, entity, gained[gainedStart], 'add');
  } else if (gainedEnd !== gainedStart) {
    reconcileGainedTraits(ctx, entity, gained, gainedStart, gainedEnd);
  }
}
