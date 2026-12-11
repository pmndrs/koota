import { assertsEnabled } from '../build-flags';
import { beginDefer, beginRootDefer, deferCommand, endDefer, endRootDefer } from '../command/buffer';
import { releaseIdentifierTrait } from '../identifier/ownership';
import { $internal } from '../internal';
import { removeMachineTrait } from '../machine/transitions';
import { dropEntityFromBatches } from '../query/membership';
import {
  enterTraitlessQueries,
  exitTraitlessQueries,
  reconcileDyingTraitQueries,
} from '../query/reconciliation';
import { dropTargetQueries } from '../query/registry';
import { IsExcluded } from '../query/terms';
import { AWAITING_BIT, releaseDependents } from '../relation/cascade';
import { removeDyingPairs } from '../relation/pairs';
import { noop } from '../storage/accessors';
import { clearEntitySubscriptions } from '../trait/hooks';
import { EMPTY_MASK_PAGE, REMOVED_WORD } from '../trait/mask-table';
import { hasTraitMembership } from '../trait/membership';
import { applyAddBatch, applyAddOne, emitTraitRemoval } from '../trait/ops';
import type { ConfigurableTrait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  allocateEntity,
  assertAliveOrWorldDestroyed,
  freeEntity,
  isEntityAlive,
} from './entity-index';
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

  beginDefer(ctx);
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
    endDefer(ctx);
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
 * Each entity notifies, writes then settles. The notify phase covers every trait it holds before
 * the first one leaves, so each hook sees the entity whole.
 * Same-world destroys from hooks are deferred, so each world walks one cascade at a time even
 * when hooks enter another world. The loop body is written in place on purpose. It keeps this
 * function above the 460 bytes TurboFan inlines, so it compiles on its own and trait removal gets
 * an inlining budget that the caller's loop does not share.
 */
export function applyDestroyEntity(ctx: WorldContext, root: Entity) {
  const entityQueue = ctx.destroyQueue;
  try {
    for (let entity: Entity | undefined = root; entity !== undefined; entity = entityQueue.pop()) {
      // A cycle or shared descendant can enqueue a handle more than once.
      if (!isEntityAlive(ctx.entityIndex, entity)) continue;
      const eid = getEntityId(entity);

      // Only an id something has pointed at has sources to settle. Sources that die with the
      // entity go first, so it waits on the stack under them.
      const flags = ctx.targetFlags[eid >>> 10];
      if (
        flags !== undefined &&
        flags[eid & 1023] !== 0 &&
        releaseDependents(ctx, entity, eid, entityQueue, flags)
      )
        continue;
      ctx.destroying = entity;

      if (ctx.entityDestroySubscriptions.size > 0 && entity !== ctx.worldEntity) {
        emitEntityDestroy(ctx, entity);
      }
      const pageId = eid >>> 10;
      const offset = eid & 1023;
      const slot = offset << 2;
      const entityMasks = ctx.entityMasks;
      // The notify phase. Only a trait that has had a remove subscriber is looked at, so a world
      // without one skips it. Hooks run under the defer scope, so the masks hold still through it.
      const observed = ctx.observedRemovals;
      for (let g = 0; g < observed.length; g++) {
        const traitsByBit = ctx.traitsByBit[g];
        for (let word = entityMasks[g][pageId][slot] & observed[g]; word !== 0; word &= word - 1) {
          emitTraitRemoval(ctx, entity, traitsByBit[31 - Math.clz32(word & -word)]);
        }
      }
      // The write and settle phases. Remove every trait the masks still hold. A removal may
      // cascade into others, so the word is read again after each one.
      for (let g = 0; g < entityMasks.length; g++) {
        const page = entityMasks[g][pageId];
        if (page === EMPTY_MASK_PAGE) continue;
        const traitsByBit = ctx.traitsByBit[g];
        let word = page[slot];
        while (word !== 0) {
          const low = word & -word;
          const instance = traitsByBit[31 - Math.clz32(low)];
          removeTraitFromDyingEntity(ctx, entity, eid, page, slot, instance);
          // Clear the bit by hand in case removal declined, so the walk always ends.
          word = page[slot] & ~low;
        }
      }

      freeEntity(ctx.entityIndex, entity);

      const targetQueries = ctx.targetQueries[pageId]?.[offset];
      if (targetQueries) dropTargetQueries(ctx, targetQueries, entity);

      if (ctx.notQueries.length !== 0) exitTraitlessQueries(ctx, entity);

      if (ctx.entitySubscribedInstances.size !== 0) clearEntitySubscriptions(ctx, entity);

      forgetEntity(ctx, entity);
    }
  } finally {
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
  if (traitCtx.remove !== noop) traitCtx.remove(ctx, eid, instance.store);
  page[slot] &= ~instance.bitflag;
  page[slot + REMOVED_WORD] |= instance.bitflag;
  instance.version++;
  // Most traits have no query to leave, so the check stays here and the work is a call.
  if (instance.reconcileMembership !== undefined) {
    reconcileDyingTraitQueries(ctx, entity, instance, undefined);
  }
}

/** A machine, an identifier and a relation each remove their own trait from a dying entity. */
function removeSpecialDyingTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const kind = instance.trait[$internal].kind;
  if (kind === 'machine') removeMachineTrait(ctx, entity, instance.trait, true);
  else if (kind === 'identifier') releaseIdentifierTrait(ctx, entity, instance);
  else removeDyingPairs(ctx, entity, instance);
}

/**
 * Clear what the masks record of a destroyed entity so its id starts clean. A tracking batch can
 * still list the entity under a trait it has held, so those queries let go of it here.
 */
function forgetEntity(ctx: WorldContext, entity: Entity) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < entityMasks.length; g++) {
    const page = entityMasks[g][pageId];
    if (page === EMPTY_MASK_PAGE) continue;
    // A removal that declined leaves its bit held.
    let word = page[slot] | page[slot + REMOVED_WORD];
    const traits = ctx.traitsByBit[g];
    while (word !== 0) {
      const low = word & -word;
      const queries = traits[31 - Math.clz32(low)].trackingQueries;
      for (let i = 0; i < queries.length; i++) dropEntityFromBatches(queries[i], entity);
      word &= ~low;
    }
    page[slot] = 0;
    page[slot + REMOVED_WORD] = 0;
  }
}
