import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import type { Hook } from '../hook/types';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { BatchReconcile, HeldCall, WriteBatch } from './types';

/**
 * A command that changes several things is one change in phases, and each phase covers all of
 * them before the next begins. The batch holds the later phases while the writes run. A write
 * takes the batch as its last argument, lists what changed and hands over its reconcile and
 * notify work. The command reads the four marks before its first write and publishes when the
 * last is in place. The query domain then reconciles the batch and the held hooks run. A command
 * that notifies first, as a removal does, has done so before its first write. A write on its own
 * takes no batch and runs its phases in a row.
 */
/* @inline */
export function createWriteBatch(): WriteBatch {
  return {
    traits: [],
    traitCount: 0,
    flipped: [],
    flippedCount: 0,
    updates: [],
    updateCount: 0,
    hooks: [],
    hookCount: 0,
    lentTraits: undefined,
    lentValues: undefined,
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
export function returnLists(batch: WriteBatch, traits: TraitInstance[], values: unknown[]) {
  while (traits.length > 1) {
    traits.pop();
    values.pop();
  }
  values[0] = undefined;
  batch.lentTraits = traits;
  batch.lentValues = values;
}

/** Hands back a borrowed list of traits that came with no values, as a removal or a placement has. */
export function returnTraitList(batch: WriteBatch, traits: TraitInstance[]) {
  while (traits.length > 1) traits.pop();
  batch.lentTraits = traits;
}

/** Hold a call for the reconcile phase, the one that brings the queries of a write up to date. */
export function holdReconcile(
  batch: WriteBatch,
  call: HeldCall,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown
) {
  const updates = batch.updates;
  const count = batch.updateCount;
  updates[count] = call;
  updates[count + 1] = a;
  updates[count + 2] = b;
  updates[count + 3] = c;
  updates[count + 4] = d;
  batch.updateCount = count + 5;
}

/** Hold a call for the notify phase. Hooks run in the order they were handed over. */
export function holdNotify(
  batch: WriteBatch,
  call: HeldCall,
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown,
  e?: unknown
) {
  const hooks = batch.hooks;
  const count = batch.hookCount;
  hooks[count] = call;
  hooks[count + 1] = a;
  hooks[count + 2] = b;
  hooks[count + 3] = c;
  hooks[count + 4] = d;
  hooks[count + 5] = e;
  batch.hookCount = count + 6;
}

/**
 * Hold a hook for the notify phase. It is emitted with the entity and the target. A second hook
 * is emitted right after the first, as the change hook of a trait is after its add hook.
 */
/* @inline */
export function holdEmit(
  batch: WriteBatch,
  hook: Hook,
  target: string | number | undefined,
  then: Hook | undefined
) {
  const hooks = batch.hooks;
  const count = batch.hookCount;
  hooks[count] = hook;
  hooks[count + 1] = target;
  hooks[count + 2] = then;
  batch.hookCount = count + 6;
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
  else holdReconcile(batch, call, a, b, c, d);
}

/**
 * The notify phase of a write. Part of a batch, it waits its turn behind the hooks of the writes
 * before it. A write on its own notifies now.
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
  else holdNotify(batch, call, a, b, c, d, e);
}

/**
 * The reconcile and notify phases of a batch. Queries are brought up to date against the final
 * state, then the held hooks run in the order they were handed over. A hook that throws ends the
 * delivery. A command made inside a hook runs while this batch is still publishing, so each batch
 * works above the marks it found and returns to them.
 */
export function publishBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  flippedStart: number,
  updateStart: number,
  hookStart: number,
  reconcile: BatchReconcile
) {
  try {
    if (batch.traitCount !== traitStart || batch.updateCount !== updateStart) {
      reconcile(ctx, entity, batch, traitStart, flippedStart, updateStart);
    }
    const hookEnd = batch.hookCount;
    if (hookEnd !== hookStart) runHeldHooks(ctx, entity, batch.hooks, hookStart, hookEnd);
  } finally {
    batch.traitCount = traitStart;
    batch.flippedCount = flippedStart;
    batch.updateCount = updateStart;
    batch.hookCount = hookStart;
  }
}

/** Run the calls the reconcile phase holds between two marks. */
export function runHeldUpdates(
  ctx: WorldContext,
  entity: Entity,
  updates: unknown[],
  start: number,
  end: number
) {
  for (let i = start; i < end; i += 5) {
    (updates[i] as HeldCall)(
      ctx,
      entity,
      updates[i + 1],
      updates[i + 2],
      updates[i + 3],
      updates[i + 4]
    );
  }
}

/** Run what the notify phase holds between two marks. An entry is a hook or a call. */
function runHeldHooks(
  ctx: WorldContext,
  entity: Entity,
  hooks: unknown[],
  start: number,
  end: number
) {
  for (let i = start; i < end; i += 6) {
    const held = hooks[i] as Hook | HeldCall;
    if (typeof held !== 'function') {
      const target = hooks[i + 1] as string | number | undefined;
      emit(held, entity, target);
      const then = hooks[i + 2] as Hook | undefined;
      if (then !== undefined) emit(then, entity, target);
    } else {
      held(ctx, entity, hooks[i + 1], hooks[i + 2], hooks[i + 3], hooks[i + 4], hooks[i + 5]);
    }
  }
}
