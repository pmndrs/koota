import type { Entity } from '../entity/types';
import { reconcileSeveralTraits } from '../query/reconciliation';
import { batchQueryUpdates } from '../query/updates';
import type { WorldContext } from '../world/types';
import { emitTraitAdded } from './hooks';
import type { TraitInstance, WriteBatch } from './types';

/** The reconcile and notify phases of an add of several traits. */
export function publishAddBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number,
  hookStart: number
) {
  publishBatch(ctx, entity, batch, traitStart, updateStart, hookStart, reconcileGainedBatch);
}

/** The reconcile phase of a removal of several traits, then the hooks its writes handed over. */
export function publishRemoveBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number,
  hookStart: number
) {
  publishBatch(ctx, entity, batch, traitStart, updateStart, hookStart, reconcileLostBatch);
}

/**
 * Queries are matched against the final state, then the held hooks run in the order they were
 * handed over. A hook that throws ends the delivery. A spawn or a removal inside a hook works
 * while this batch is still publishing, so each batch works above the marks it found and returns
 * to them. Written once and compiled into the add and the removal, so neither pays for the other.
 */
/* @inline */
function publishBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number,
  hookStart: number,
  reconcile: typeof reconcileGainedBatch
) {
  try {
    if (batch.traitCount !== traitStart || batch.updateCount !== updateStart) {
      if (ctx.subscribedQueryCount) {
        batchQueryUpdates(ctx, entity, reconcile, batch, traitStart, updateStart);
      } else reconcile(ctx, entity, batch, traitStart, updateStart);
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

function reconcileGainedBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number
) {
  reconcileBatch(ctx, entity, batch, traitStart, updateStart, 'add');
}

function reconcileLostBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number
) {
  reconcileBatch(ctx, entity, batch, traitStart, updateStart, 'remove');
}

/** Membership is final here, so nothing can match a query that the whole change does not. */
/* @inline */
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
