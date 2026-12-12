import type { Entity } from '../entity/types';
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
