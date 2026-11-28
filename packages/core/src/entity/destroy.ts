import { assertsEnabled } from '../build-flags';
import { beginApply, beginRootDefer, deferCommand, endApply, endRootDefer } from '../command/buffer';
import { releaseIdentifierTrait } from '../identifier/ownership';
import { $internal } from '../internal';
import { removeMachineTrait } from '../machine/transitions';
import { dropEntityFromBatches } from '../query/membership';
import { exitTraitlessQueries, reconcileDyingTraitQueries } from '../query/reconciliation';
import { dropTargetQueries } from '../query/registry';
import { IsExcluded } from '../query/terms';
import { AWAITING_BIT, queueOwnedTargets, releaseDependents } from '../relation/cascade';
import { clearRetainedPairs, syncOrderedViews } from '../relation/pairs';
import { detachRelationTargets, getStoredRelationTargets } from '../relation/targets';
import { applyReleaseRow, deferReleaseRow, reserveRow } from '../storage/table';
import { clearEntitySubscriptions, emit } from '../trait/hooks';
import { DESTROYED_WORD, EMPTY_MASK_PAGE, REMOVED_WORD } from '../trait/mask-table';
import { clearDyingTraitMembership, hasTraitMembership } from '../trait/membership';
import { applyAddBatch, applyAddOne } from '../trait/ops';
import type { ConfigurableTrait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { assertAliveOrWorldDestroyed, freeEntity, isEntityAlive } from './entity-index';
import { getEntityId } from './handle';
import type { Entity } from './types';

function emitEntitySpawn(ctx: WorldContext, entity: Entity) {
  if (!hasTraitMembership(ctx, entity, IsExcluded)) {
    for (const sub of ctx.entitySpawnSubscriptions) sub(entity);
  }
}

export function createEmptyEntity(ctx: WorldContext): Entity {
  const entity = allocateEntity(ctx.entityIndex);
  if (ctx.notQueries.length === 0 && ctx.entitySpawnSubscriptions.size === 0) return entity;

  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }

  return entity;
}

export function createEntityWithOne(ctx: WorldContext, config: ConfigurableTrait): Entity {
  const entity = allocateEntity(ctx.entityIndex);

  // Several table traits share one row, which is placed once before they arrive.
  const reserved = ctx.tables !== undefined && traits.length > 1 && reserveRow(ctx, entity, traits);
  beginApply(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    applyAddOne(ctx, entity, config);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }

  return entity;
}

/** Spawns an entity with several traits. The rest parameter keeps the caller's array local. */
export function createEntityRest(ctx: WorldContext, ...traits: ConfigurableTrait[]): Entity {
  const entity = allocateEntity(ctx.entityIndex);

  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    applyAddBatch(ctx, entity, traits);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    // A trait that threw leaves the row in transit. It settles with the world.
    if (reserved) deferReleaseRow(ctx, entity);
    endApply(ctx);
  }

  return entity;
}

export function destroyEntity(ctx: WorldContext, entity: Entity) {
  if (assertsEnabled) {
    assertAliveOrWorldDestroyed(ctx, entity);
  }
  if (ctx.deferDepth !== 0) /* @cold */ {
    deferCommand(ctx, applyDestroyEntity, entity, undefined, undefined);
  } else {
    beginRootDefer(ctx);
    try {
      applyDestroyEntity(ctx, entity);
    } finally {
      endRootDefer(ctx);
    }
  }
}

/**
 * The destroy as a command. Destroys the entity and everything its relations cascade to. A source
 * is destroyed before its target, so its hooks never see a pair that points at a dead entity.
 * Each entity notifies, writes then reconciles. The notify phase covers every trait it holds before
 * the first one leaves, so each hook sees the entity whole.
 * Same-world destroys from hooks are deferred, so each world walks one cascade at a time even
 * when hooks enter another world. The loop body is written in place on purpose. It keeps this
 * function above the 460 bytes TurboFan inlines, so it compiles on its own and trait removal gets
 * an inlining budget that the caller's loop does not share.
 */
export function applyDestroyEntity(ctx: WorldContext, root: Entity) {
  const entityQueue = ctx.destroyQueue;
  const entityIndex = ctx.entityIndex;
  try {
    for (let entity: Entity | undefined = root; entity !== undefined; entity = entityQueue.pop()) {
      // A cycle or shared descendant can enqueue a handle more than once.
      if (!isEntityAlive(entityIndex, entity)) continue;
      const eid = getEntityId(entity);
      const pageId = eid >>> 10;
      const offset = eid & 1023;

      // Only an id something has pointed at has sources to release. Sources that die with the
      // entity go first, so it waits on the stack under them.
      const flags = ctx.targetFlags[pageId];
      if (
        flags !== undefined &&
        flags[offset] !== 0 &&
        releaseDependents(ctx, entity, eid, entityQueue, flags)
      )
        continue;
      ctx.destroying = entity;

      if (ctx.entityDestroySubscriptions.size > 0 && entity !== ctx.worldEntity) {
        emitEntityDestroy(ctx, entity);
      }
      const slot = offset << 2;
      if (ctx.observedRemovals.length !== 0) emitEntityRemovals(ctx, entity, pageId, slot);

      // The write and reconcile phases. Remove every trait the masks still hold. A removal may
      // cascade into others, so the word is read again after each one.
      const entityMasks = ctx.entityMasks;
      const tracked = ctx.trackedTraits;
      let deferForget = false;
      for (let g = 0; g < entityMasks.length; g++) {
        const page = entityMasks[g][pageId];
        if (page === EMPTY_MASK_PAGE) continue;
        let word = page[slot];
        if (word !== 0) {
          const initial = word;
          const traitsByBit = ctx.traitsByBit[g];
          do {
            const low = word & -word;
            const instance = traitsByBit[31 - Math.clz32(low)];
            removeTraitFromDyingEntity(ctx, entity, eid, page, slot, instance);
            // Clear the bit by hand in case removal declined, so the walk always ends.
            word = page[slot] & ~low;
          } while (word !== 0);
          page[slot] = 0;
          if (g < tracked.length) {
            const mask = initial & tracked[g];
            if (mask !== 0) page[slot + REMOVED_WORD] |= mask;
          }
        }
        if (tracked.length === 0) page[slot + REMOVED_WORD] = 0;
        else deferForget = true;
      }

      freeEntity(entityIndex, entity);

      const targetQueries = ctx.targetQueries[pageId]?.[offset];
      if (targetQueries) dropTargetQueries(ctx, targetQueries, entity);

      if (ctx.notQueries.length !== 0) exitTraitlessQueries(ctx, entity);

      if (ctx.entitySubscribedInstances.size !== 0) clearEntitySubscriptions(ctx, entity);

      if (deferForget || tracked.length !== 0) forgetTrackedEntity(ctx, entity, pageId, slot);
    }
  } finally {
    // A hook that threw leaves the dying entity's row in transit.
    if (ctx.tables !== undefined && ctx.destroying !== undefined) {
      applyReleaseRow(ctx, ctx.destroying);
    }
    ctx.destroying = undefined;
    // Only a throw leaves entries behind. Trimming the length reallocates, so do it only then.
    if (entityQueue.length !== 0) {
      for (let i = 0; i < entityQueue.length; i++) {
        const id = getEntityId(entityQueue[i]);
        const flags = ctx.targetFlags[id >>> 10];
        if (flags !== undefined) flags[id & 1023] &= ~AWAITING_BIT;
      }
      entityQueue.length = 0;
    }
  }
}

function emitEntityDestroy(ctx: WorldContext, entity: Entity) {
  for (const sub of ctx.entityDestroySubscriptions) sub(entity);
}

/**
 * The notify phase of destroy. Only a trait that has had a remove subscriber is looked at. Hooks
 * run under the defer scope, so the masks hold still through it.
 */
function emitEntityRemovals(ctx: WorldContext, entity: Entity, pageId: number, slot: number) {
  const observed = ctx.observedRemovals;
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < observed.length; g++) {
    const mask = observed[g];
    if (mask === 0) continue;
    let word = entityMasks[g][pageId][slot] & mask;
    if (word === 0) continue;
    const traitsByBit = ctx.traitsByBit[g];
    do {
      emitTraitRemoval(ctx, entity, traitsByBit[31 - Math.clz32(word & -word)]);
      word &= word - 1;
    } while (word !== 0);
  }
}

/** A dying entity lets go of the value and leaves the queries of the trait. */
function removeTraitFromDyingEntity(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  page: Uint32Array,
  slot: number,
  instance: TraitInstance
) {
  const traitCtx = instance.trait[$internal];
  if (traitCtx.kind !== 'trait') /* @cold */ {
    removeSpecialDyingTrait(ctx, entity, instance);
    return;
  }
  const remove = traitCtx.remove;
  if (remove !== noop) remove(eid, instance.store);
  page[slot] &= ~instance.bitflag;
  instance.version++;
  // Most traits have no query to leave, so the check stays here and the work is a call.
  if (instance.reconcileMembership !== undefined) {
    reconcileDyingTraitQueries(ctx, entity, instance, undefined);
  }
}

/** A machine, an identifier and a relation each remove their own trait from a dying entity. */
function removeSpecialDyingTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const kind = instance.trait[$internal].kind;
  if (kind === 'machine') removeMachineTrait(ctx, entity, instance.trait, true, undefined);
  else if (kind === 'identifier') removeDyingIdentifier(ctx, entity, instance);
  else removeDyingPairs(ctx, entity, instance);
}

/**
 * Drop a destroyed entity from the tracking batches of any tracked trait it held or lost, and
 * clear the mask words so its id starts clean.
 */
function forgetTrackedEntity(ctx: WorldContext, entity: Entity, pageId: number, slot: number) {
  const entityMasks = ctx.entityMasks;
  const tracked = ctx.trackedTraits;
  for (let g = 0; g < entityMasks.length; g++) {
    const page = entityMasks[g][pageId];
    if (page === EMPTY_MASK_PAGE) continue;
    let word = page[slot + REMOVED_WORD] | page[slot + DESTROYED_WORD];
    const traits = ctx.traitsByBit[g];
    while (word !== 0) {
      const low = word & -word;
      const instance = traits[31 - Math.clz32(low)];
      const queries = instance.trackingQueries;
      for (let i = 0; i < queries.length; i++) evictEntityFromQuery(queries[i], entity);
      if (instance.relationTargets !== undefined) clearRetainedPairs(instance, eid);
      else instance.trait[$internal].clear?.(eid, instance.store);
      word &= ~low;
    }
    page[slot] = 0;
    page[slot + REMOVED_WORD] = 0;
  }
}
