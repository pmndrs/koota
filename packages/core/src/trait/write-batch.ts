import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import { reconcileSeveralTraits } from '../query/reconciliation';
import { batchQueryUpdates } from '../query/updates';
import type { WorldContext } from '../world/types';
import type { HeldCall, TraitInstance, WriteBatch } from './types';

/**
 * An add or a removal of several traits is one change in phases, and each phase covers every
 * trait before the next begins. An add writes, reconciles queries, then notifies hooks. A removal
 * notifies first, so a hook sees the entity whole, then writes and reconciles. A write that
 * belongs to such a change takes its batch as the last argument and hands it the reconcile and
 * notify work, which the batch runs once every write is in place. A write on its own takes no
 * batch and runs its phases in a row.
 */
export function createWriteBatch(): WriteBatch {
  return { traits: [], traitCount: 0, updates: [], updateCount: 0, hooks: [], hookCount: 0 };
}

/**
 * The reconcile and notify phases of a batch. Queries are matched against the final state, then
 * the held hooks run in the order they were handed over. A hook that throws ends the delivery.
 * A spawn or a removal inside a hook works while this batch is still publishing, so each batch
 * works above the marks it found and returns to them.
 */
export function publishWriteBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number,
  hookStart: number,
  eventType: 'add' | 'remove'
) {
  try {
    if (batch.traitCount !== traitStart || batch.updateCount !== updateStart) {
      if (ctx.subscribedQueryCount) {
        batchQueryUpdates(ctx, entity, reconcileBatch, batch, traitStart, updateStart, eventType);
      } else reconcileBatch(ctx, entity, batch, traitStart, updateStart, eventType);
    }
    if (batch.hookCount !== hookStart) {
      runHeldCalls(ctx, entity, batch.hooks, hookStart, batch.hookCount);
    }
  } finally {
    batch.traitCount = traitStart;
    batch.updateCount = updateStart;
    batch.hookCount = hookStart;
  }
}

/** Membership is final here, so nothing can match a query that the whole change does not. */
function reconcileBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number,
  eventType: 'add' | 'remove'
) {
  if (batch.updateCount !== updateStart) {
    runHeldCalls(ctx, entity, batch.updates, updateStart, batch.updateCount);
  }
  const traits = batch.traits;
  const traitEnd = batch.traitCount;
  // One trait has no query to share, so it reconciles as a single add or removal does.
  if (traitEnd - traitStart === 1) {
    traits[traitStart].reconcileMembership!(ctx, entity, traits[traitStart], eventType);
  } else if (traitEnd !== traitStart) {
    reconcileSeveralTraits(ctx, entity, traits, traitStart, traitEnd, eventType);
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

/** Hold the one call that reconciles the queries of a pair, an identifier or a machine. */
export function holdQueryUpdate(
  batch: WriteBatch,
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
  batch: WriteBatch,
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
  batch: WriteBatch,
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
 * The notify phase of an added trait or pair. Add hooks see the initial value first. Part of a
 * batch, they wait until every write of the batch is in place.
 */
export /* @inline */ function notifyTraitAdded(
  entity: Entity,
  batch: WriteBatch | undefined,
  data: TraitInstance,
  target: string | number | undefined
) {
  if (batch === undefined) emitTraitAdded(entity, data, target);
  else holdTraitAdded(batch, data, target);
}

/** @inline */
export function emitTraitAdded(
  entity: Entity,
  data: TraitInstance,
  target: string | number | undefined
) {
  emit(data.addHook, entity, target);
  emit(data.changeHook, entity, target);
}

/** Scope moves and key replacements tell the old target after the new one is in place. */
export function notifyReplacedTarget(
  entity: Entity,
  batch: WriteBatch | undefined,
  data: TraitInstance,
  target: string | number
) {
  if (batch === undefined) emit(data.removeHook, entity, target);
  else holdHook(batch, emitReplacedTarget, data, target);
}

function emitReplacedTarget(
  _ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  target: string | number
) {
  emit(data.removeHook, entity, target);
}

/**
 * The reconcile phase of a write, the call that brings its queries up to date. Part of a batch, it
 * waits until every write of the batch is in place. A write on its own reconciles now.
 */
/** @inline */
export function reconcileWrite(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch | undefined,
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
  batch: WriteBatch | undefined,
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
