import { isArchetypeQuiet, isTraitQuiet } from '../archetype/graph';
import { getArchetype, holdDyingRow, placeEntity, placeRow, releaseRow } from '../archetype/rows';
import { placeWithTraits } from '../archetype/move';
import { assertsEnabled } from '../build-flags';
import { beginDefer, beginRootDefer, deferCommand, endDefer, endRootDefer } from '../command/buffer';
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
import { clearEntitySubscriptions, emit } from '../trait/hooks';
import { EMPTY_MASK_PAGE, REMOVED_WORD } from '../trait/mask-table';
import {
  clearDyingTraitMembership,
  dropDeclinedMembership,
  hasTraitMembership,
} from '../trait/membership';
import { applyAddTrait } from '../trait/ops';
import type { ConfigurableTrait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  allocateEntity,
  assertAliveOrWorldDestroyed,
  isEntityAlive,
  releaseEntity,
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
  const graph = ctx.archetypes;
  placeEntity(graph, entity);
  // Most entities are born with nobody listening, which takes one step. One with no traits goes
  // to the first archetype and one with table traits straight to its own.
  if (ctx.notQueries.length === 0 && ctx.entitySpawnSubscriptions.size === 0) {
    if (traits.length === 0) {
      placeRow(graph, graph.root, entity, getEntityId(entity));
      return entity;
    }
    if (placeWithTraits(ctx, entity, traits)) return entity;
  }

  return finishEntity(ctx, entity, traits);
}

/**
 * The rest of a spawn that somebody listens to, or whose traits the short way cannot place. Kept
 * out of createEntity so the common spawn stays small enough to inline.
 */
export function finishEntity(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]): Entity {
  // Every entity has a row. One without a table trait waits in the first archetype.
  placeRow(ctx.archetypes, ctx.archetypes.root, entity, getEntityId(entity));
  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    applyAddOne(ctx, entity, config);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }

    // Spawn is create then add. Plain traits that follow one another arrive in one move.
    if (traits.length !== 0) applyAddTrait(ctx, entity, traits);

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

/** The destroy as a command. Most entities leave by the short path and the rest by the cascade. */
export function applyDestroyEntity(ctx: WorldContext, entity: Entity) {
  if (!destroyQuietEntity(ctx, entity)) destroyCascade(ctx, entity);
}

/**
 * The destroy of an entity nobody is told about. It has never been the target of a pair, no
 * query is anchored on it and it holds nothing but plain traits that nobody listens to, in a
 * table or by entity id. Then there is no cascade to walk and no hook to run, so its row, its
 * place in the archetype and its id go with no step per table trait and one short step per trait
 * kept by entity id. Returns false, having changed nothing, when any of that does not hold.
 */
function destroyQuietEntity(ctx: WorldContext, entity: Entity): boolean {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const offset = eid & 1023;
  const flags = ctx.targetFlags[pageId];
  if (
    (flags !== undefined && flags[offset] !== 0) ||
    ctx.entityDestroySubscriptions.size !== 0 ||
    ctx.notQueries.length !== 0 ||
    ctx.entitySubscribedInstances.size !== 0 ||
    ctx.targetQueries[pageId]?.[offset] !== undefined ||
    !isEntityAlive(ctx.entityIndex, entity)
  ) {
    return false;
  }
  const archetype = getArchetype(ctx.archetypes, entity);
  const slot = offset << 2;
  if (!isArchetypeQuiet(archetype) || !holdsQuietBits(ctx, pageId, slot)) return false;
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  dropQuietBits(ctx, eid, pageId, slot);
  releaseRow(ctx.archetypes, eid);
  releaseEntity(ctx.entityIndex, entity);
  return true;
}

/**
 * Whether every trait an entity holds by entity id is a plain one nobody listens to, with no
 * removal left to settle.
 */
function holdsQuietBits(ctx: WorldContext, pageId: number, slot: number) {
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < entityMasks.length; g++) {
    const page = entityMasks[g][pageId];
    if (page === EMPTY_MASK_PAGE) continue;
    if (page[slot + REMOVED_WORD] !== 0) return false;
    let bits = page[slot];
    const traits = ctx.traitsByBit[g];
    while (bits !== 0) {
      const low = bits & -bits;
      bits &= ~low;
      const instance = traits[31 - Math.clz32(low)];
      if (instance.trait[$internal].kind !== 'trait' || !isTraitQuiet(instance)) return false;
    }
  }
  return true;
}

/**
 * Lets go of the traits a quietly destroyed entity holds by entity id: the record of holding
 * them and any value they keep. The row that goes with the entity takes its marks.
 */
function dropQuietBits(ctx: WorldContext, eid: number, pageId: number, slot: number) {
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < entityMasks.length; g++) {
    const page = entityMasks[g][pageId];
    let bits = page[slot];
    if (bits === 0) continue;
    page[slot] = 0;
    const traits = ctx.traitsByBit[g];
    while (bits !== 0) {
      const low = bits & -bits;
      bits &= ~low;
      const instance = traits[31 - Math.clz32(low)];
      instance.membership++;
      instance.version++;
      instance.trait[$internal].clear?.(eid, instance.store);
    }
  }
}

/**
 * Destroys the entity and everything its relations cascade to. A source is destroyed before its
 * target, so its hooks never see a pair that points at a dead entity. Same-world destroys from
 * hooks are deferred, so each world walks one cascade at a time even when hooks enter another
 * world. The loop body is written in place on purpose. It keeps this function above the 460 bytes
 * TurboFan inlines, so it compiles on its own and trait removal and eviction get an inlining
 * budget that the caller's loop does not share.
 */
function destroyCascade(ctx: WorldContext, root: Entity) {
  const entityQueue = ctx.destroyQueue;
  entityQueue.push(root);
  // The entity that has given up its row and has not finished leaving.
  let leaving: Entity | undefined;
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
      const pageId = eid >>> 10;
      const offset = eid & 1023;
      const slot = offset << 2;
      if (ctx.observedRemovals.length !== 0) emitEntityRemovals(ctx, entity, pageId, slot);

      // The write and reconcile phases. Remove every trait the masks still hold. A removal may
      // cascade into others, so the word is read again after each one.
      const entityMasks = ctx.entityMasks;
      // The table traits the entity holds, which its row keeps saying until it is released.
      const words = getArchetype(ctx.archetypes, entity).words;
      // What the entity holds now is what it leaves. A query without a list reads this to tell
      // whether the entity was in it, once the traits have started to go.
      ctx.destroyId++;
      for (let g = 0; g < entityMasks.length; g++) {
        ctx.dyingHeld[g] = entityMasks[g][pageId][slot] | (g < words.length ? words[g] : 0);
      }
      // A destroy follows the order of a move. Remove hooks run first, while the entity holds
      // everything, and the other kinds release their own state. The held words are recorded
      // so Removed query filters match the traits the entity held at destruction.
      for (let g = 0; g < entityMasks.length; g++) {
        const page = entityMasks[g][pageId];
        const table = g < words.length ? words[g] : 0;
        const traitsByBit = ctx.traitsByBit[g];
        let rest = page[slot] | table;
        while (rest !== 0) {
          const low = rest & -rest;
          rest &= ~low;
          // The removal of another kind can take a trait with it before its turn.
          if (((page[slot] | table) & low) === 0) continue;
          const instance = traitsByBit[31 - Math.clz32(low)];
          if (instance.trait[$internal].kind !== 'trait') {
            removeSpecialDyingTrait(ctx, entity, instance);
          } else emit(instance.removeSubscriptions, entity);
        }
        if (tracked.length === 0) page[slot + REMOVED_WORD] = 0;
        else deferForget = true;
      }
      // The archetype stops listing the entity, and each plain trait then leaves and its queries
      // let go. The row stays until they have, so their hooks can still read it, and walks step
      // around it.
      holdDyingRow(ctx.archetypes, entity);
      leaving = entity;
      for (let g = 0; g < entityMasks.length; g++) {
        const traitsByBit = ctx.traitsByBit[g];
        let rest = entityMasks[g][pageId][slot] | (g < words.length ? words[g] : 0);
        while (rest !== 0) {
          const low = rest & -rest;
          rest &= ~low;
          const instance = traitsByBit[31 - Math.clz32(low)];
          // A removal that declined keeps its bit. It is cleared with the rest below.
          if (instance.trait[$internal].kind !== 'trait') continue;
          instance.trait[$internal].remove(ctx, eid, instance.store);
          finishDyingTraitRemoval(ctx, entity, instance, undefined);
        }
      }
      releaseRow(ctx.archetypes, eid);
      releaseEntity(ctx.entityIndex, entity);

      const targetQueries = ctx.targetQueries[pageId]?.[offset];
      if (targetQueries) dropTargetQueries(ctx, targetQueries, entity);

      if (ctx.notQueries.length !== 0) exitTraitlessQueries(ctx, entity);

      if (ctx.entitySubscribedInstances.size !== 0) clearEntitySubscriptions(ctx, entity);

      // A removal that declined leaves its bit held. Clear what remains, keeping history.
      for (let i = 0; i < entityMasks.length; i++) {
        const page = entityMasks[i][pageId];
        if (page === EMPTY_MASK_PAGE || page[slot] === 0) continue;
        dropDeclinedMembership(ctx, entity, i, page[slot]);
        page[slot] = 0;
      }
      evictEntity(ctx, entity);
      leaving = undefined;
    }
  } finally {
    ctx.destroying = undefined;
    if (leaving !== undefined) releaseDyingEntity(ctx, leaving);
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

/**
 * A hook threw after the entity left its archetype. What it still holds is released without
 * running hooks, so no entity stays alive outside every archetype. The error still reaches the
 * caller.
 */
function releaseDyingEntity(ctx: WorldContext, entity: Entity) {
  const eid = getEntityId(entity);
  const words = getArchetype(ctx.archetypes, entity).words;
  releaseRow(ctx.archetypes, eid);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  const entityMasks = ctx.entityMasks;
  for (let g = 0; g < entityMasks.length; g++) {
    const traitsByBit = ctx.traitsByBit[g];
    let rest = entityMasks[g][pageId][slot] | (g < words.length ? words[g] : 0);
    while (rest !== 0) {
      const low = rest & -rest;
      rest &= ~low;
      const instance = traitsByBit[31 - Math.clz32(low)];
      if (instance.trait[$internal].kind === 'trait') {
        instance.trait[$internal].remove(ctx, eid, instance.store);
      }
      clearDyingTraitMembership(ctx, entity, instance);
      const queries = instance.queries;
      for (let i = 0; i < queries.length; i++) evictEntityFromQuery(queries[i], entity);
    }
  }
  const traitless = ctx.notQueries;
  for (let i = 0; i < traitless.length; i++) evictEntityFromQuery(traitless[i], entity);
  releaseEntity(ctx.entityIndex, entity);
  const targetQueries = ctx.targetQueries[pageId]?.[eid & 1023];
  if (targetQueries) dropTargetQueries(ctx, targetQueries, entity, false);
  if (ctx.entitySubscribedInstances.size !== 0) clearEntitySubscriptions(ctx, entity);
  evictEntity(ctx, entity);
}

function emitEntityDestroy(ctx: WorldContext, entity: Entity) {
  for (const sub of ctx.entityDestroySubscriptions) sub(entity);
}

/** Release auxiliary membership before recording a dying trait's removal. */
function removeSpecialDyingTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const context = instance.trait[$internal];
  if (context.kind === 'machine') {
    removeMachineTrait(ctx, entity, instance.trait, true);
  } else if (context.kind === 'identifier') {
    releaseIdentifierTrait(ctx, entity, instance);
  } else {
    const targets = getStoredRelationTargets(instance, entity);
    for (const target of targets) emit(instance.removeSubscriptions, entity, target);
    detachRelationTargets(instance, entity);
    // Other hooks follow, so the entity stops holding the relation as it loses its targets. A
    // query that looks in between finds the two agree.
    clearDyingTraitMembership(ctx, entity, instance);
    reconcileDyingTraitQueries(ctx, entity, instance, targets);
    if (context.relation![$internal].autoDestroy === 'target') queueOwnedTargets(ctx, targets);
  }
}

/** @inline */
function finishDyingTraitRemoval(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  targets: readonly Entity[] | undefined
) {
  clearDyingTraitMembership(ctx, entity, instance);

  // Most traits have no query to leave, so the check stays here and the work is a call.
  if (instance.reconcileMembership !== undefined) {
    reconcileDyingTraitQueries(ctx, entity, instance, undefined);
  }
}

/** Release stored values and query entries before the slot becomes reusable. */
function evictEntity(ctx: WorldContext, entity: Entity) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  const entityMasks = ctx.entityMasks;
  const tracked = ctx.trackedTraits;
  for (let g = 0; g < entityMasks.length; g++) {
    const page = entityMasks[g][pageId];
    if (page === EMPTY_MASK_PAGE) continue;
    let word = page[slot + REMOVED_WORD];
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
  const targetQueries = ctx.targetQueries[pageId]?.[eid & 1023];
  if (targetQueries) dropTargetQueries(ctx, targetQueries, entity, true);
}
