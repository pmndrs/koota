import { hasOnlyTrackingReaders, isArchetypeQuiet } from '../archetype/graph';
import { getArchetype, holdDyingRow, releaseRow } from '../archetype/rows';
import { sharedSpace } from '../archetype/space';
import { assertsEnabled } from '../build-flags';
import { runCommand } from '../command/buffer';
import { removeDyingIdentifier } from '../identifier/ownership';
import { $internal } from '../internal';
import { removeMachineTrait } from '../machine/transitions';
import { evictEntityFromQuery } from '../query/membership';
import { exitTraitlessQueries, reconcileDyingTraitQueries } from '../query/reconciliation';
import { dropTargetQueries } from '../query/registry';
import { AWAITING_BIT, releaseDependents } from '../relation/cascade';
import { removeDyingPairs } from '../relation/pairs';
import { noop } from '../storage/accessors';
import { clearEntitySubscriptions } from '../trait/hooks';
import { EMPTY_MASK_PAGE } from '../trait/mask-table';
import {
  clearDyingTraitMembership,
  dropDeclinedMembership,
  dropQuietMembership,
  holdsQuietMembership,
  holdsTrait,
} from '../trait/membership';
import { emitTraitRemoval } from '../trait/remove';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  releaseReservation,
  assertAllocatedOrWorldDestroyed,
  freeEntity,
  isEntityAlive,
} from './entity-index';
import { getEntityId } from './handle';
import type { Entity } from './types';

/** A wave limit can discard spawn commands whose handles have already escaped. */
export function discardReservedSpawns(ctx: WorldContext) {
  const index = ctx.entityIndex;
  while (index.allocatedCount !== index.aliveCount) {
    const entity = index.dense[index.aliveCount];
    releaseUnpublishedEntity(ctx, entity);
  }
}

export function releaseUnpublishedEntity(ctx: WorldContext, entity: Entity) {
  releaseReservation(ctx.entityIndex, entity);
  if (ctx.entitySubscribedInstances.size !== 0) clearEntitySubscriptions(ctx, entity);
  const eid = getEntityId(entity);
  const queries = ctx.targetQueries[eid >>> 10]?.[eid & 1023];
  if (queries) dropTargetQueries(ctx, queries, entity);
}

export function destroyEntity(ctx: WorldContext, entity: Entity) {
  if (assertsEnabled) {
    assertAllocatedOrWorldDestroyed(ctx, entity);
  }
  runCommand(ctx, applyDestroyEntity, entity, undefined, undefined);
}

/** The destroy as a command. Most entities leave by the short path and the rest by the cascade. */
export function applyDestroyEntity(ctx: WorldContext, entity: Entity) {
  if (!destroyQuietEntity(ctx, entity)) destroyCascade(ctx, entity);
}

/**
 * Plain traits with no observers to notify can release their row and id directly. An unwatched
 * tracking query also needs to forget the entity if it is in the last batch. Check all sparse
 * memberships before evicting anything so the cascade can still run on an intact entity.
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
  const instances = archetype.instances;
  if (!holdsQuietMembership(ctx, pageId, slot)) return false;
  if (!isArchetypeQuiet(archetype) && !releaseTrackedRow(ctx, entity, instances)) return false;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  dropQuietMembership(ctx, eid, pageId, slot);
  releaseRow(ctx.archetypes, eid);
  freeEntity(ctx.entityIndex, entity);
  return true;
}

/** Unwatched readers can still hold the entity in their exposed batches. */
function releaseTrackedRow(ctx: WorldContext, entity: Entity, instances: TraitInstance[]): boolean {
  if (!hasOnlyTrackingReaders(instances)) return false;
  // Forget the exposed result once even when several traits name the same query.
  const seen = ++ctx.moveId;
  for (let i = 0; i < instances.length; i++) {
    const queries = instances[i].trackingQueries;
    for (let j = 0; j < queries.length; j++) {
      const query = queries[j];
      if (query.seenAt === seen) continue;
      query.seenAt = seen;
      evictEntityFromQuery(query, entity);
    }
  }
  return true;
}

/**
 * Destroys the entity and everything its relations cascade to. A source is destroyed before its
 * target, so its hooks never see a pair that points at a dead entity. Each entity notifies,
 * writes then reconciles. The notify phase covers every trait it holds before the first one leaves,
 * so each hook sees the entity whole. Same-world destroys from hooks are deferred, so each world
 * walks one cascade at a time even when hooks enter another world. The loop body is written in
 * place on purpose. It keeps this function above the 460 bytes TurboFan inlines, so it compiles
 * on its own and trait removal gets an inlining budget that the caller's loop does not share.
 */
function destroyCascade(ctx: WorldContext, root: Entity) {
  const entityQueue = ctx.destroyQueue;
  const ordered: TraitInstance[] | undefined = ctx.archetypes.space === sharedSpace ? undefined : [];
  // The entity that is dying and has not finished leaving.
  let leaving: Entity | undefined;

  try {
    for (let entity: Entity | undefined = root; entity !== undefined; entity = entityQueue.pop()) {
      // A cycle or shared descendant can enqueue a handle more than once.
      if (!isEntityAlive(ctx.entityIndex, entity)) continue;
      const eid = getEntityId(entity);

      // Only an id something has pointed at has sources to release. Sources that die with the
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
      // The table traits the entity holds, which its row keeps saying until it is released.
      const archetype = getArchetype(ctx.archetypes, entity);
      const words = archetype.words;
      // What the entity holds now is what it leaves. A query without a list reads this to tell
      // whether the entity was in it, once the traits have started to go.
      ctx.destroyId++;
      for (let g = 0; g < entityMasks.length; g++) {
        ctx.dyingHeld[g] = entityMasks[g][pageId][slot] | (g < words.length ? words[g] : 0);
      }
      if (ordered) prepareIsolatedRemoval(ctx, entity, eid, ordered);
      else {
        if (ctx.observedRemovals.length !== 0) emitEntityRemovals(ctx, entity);
        // The write and reconcile phases. A relation, an identifier and a machine release their own
        // state first. All are stored by entity id. The removal of one can take another with it
        // before its turn, so the word is read again after each.
        for (let g = 0; g < entityMasks.length; g++) {
          const page = entityMasks[g][pageId];
          const traitsByBit = ctx.traitsByBit[g];
          let rest = page[slot];
          while (rest !== 0) {
            const low = rest & -rest;
            const instance = traitsByBit[31 - Math.clz32(low)];
            if (instance.trait[$internal].kind !== 'trait') {
              removeSpecialDyingTrait(ctx, entity, instance);
            }
            rest = page[slot] & ~(low | (low - 1));
          }
        }
      }
      // The archetype stops listing the entity, and each plain trait then leaves and its queries
      // let go. The row stays until they have, so their hooks can still read it, and walks step
      // around it.
      holdDyingRow(ctx.archetypes, entity);
      leaving = entity;
      if (ordered) {
        for (const instance of ordered) {
          if (instance.context.kind !== 'trait' || !holdsTrait(ctx, eid, instance)) continue;
          if (instance.context.remove !== noop) instance.context.remove(eid, instance.store);
          finishDyingTraitRemoval(ctx, entity, instance);
        }
      } else {
        for (let g = 0; g < entityMasks.length; g++) {
          const traitsByBit = ctx.traitsByBit[g];
          let rest = entityMasks[g][pageId][slot] | (g < words.length ? words[g] : 0);
          while (rest !== 0) {
            const low = rest & -rest;
            rest &= ~low;
            const instance = traitsByBit[31 - Math.clz32(low)];
            // A removal that declined keeps its bit. It is cleared with the rest below.
            const context = instance.context;
            if (context.kind !== 'trait') continue;
            if (context.remove !== noop) context.remove(eid, instance.store);
            finishDyingTraitRemoval(ctx, entity, instance);
          }
        }
      }
      releaseRow(ctx.archetypes, eid);
      freeEntity(ctx.entityIndex, entity);

      if (ctx.notQueries.length !== 0) exitTraitlessQueries(ctx, entity);

      if (ctx.entitySubscribedInstances.size !== 0) clearEntitySubscriptions(ctx, entity);

      // A removal that declined leaves its bit held. Clear what remains.
      for (let i = 0; i < entityMasks.length; i++) {
        const page = entityMasks[i][pageId];
        if (page === EMPTY_MASK_PAGE || page[slot] === 0) continue;
        dropDeclinedMembership(ctx, i, page[slot]);
        page[slot] = 0;
      }
      forgetEntity(ctx, entity);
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
 * A query can register a trait before the simulation does. Use definition order for the
 * cascade, remove hooks and query exits so their order never depends on the assigned bits.
 */
function prepareIsolatedRemoval(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  ordered: TraitInstance[]
) {
  ordered.length = 0;
  for (let g = 0; g < ctx.entityMasks.length; g++) {
    for (let word = ctx.dyingHeld[g]; word !== 0; word &= word - 1) {
      ordered.push(ctx.traitsByBit[g][31 - Math.clz32(word & -word)]);
    }
  }
  ordered.sort((a, b) => a.trait.id - b.trait.id);
  for (const instance of ordered) {
    if (ctx.observedRemovals[instance.generationId] & instance.bitflag) {
      emitTraitRemoval(ctx, entity, instance);
    }
  }
  for (const instance of ordered) {
    // A machine or relation can release another trait before its turn.
    if (instance.context.kind !== 'trait' && holdsTrait(ctx, eid, instance)) {
      removeSpecialDyingTrait(ctx, entity, instance);
    }
  }
}

/**
 * A hook threw while the entity was dying. What it still holds is released without running
 * hooks, so no entity stays alive half removed. The error still reaches the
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
      const context = instance.context;
      if (context.kind === 'trait' && context.remove !== noop) context.remove(eid, instance.store);
      clearDyingTraitMembership(ctx, entity, instance);
      const queries = instance.queries;
      for (let i = 0; i < queries.length; i++) evictEntityFromQuery(queries[i], entity);
    }
  }
  const traitless = ctx.notQueries;
  for (let i = 0; i < traitless.length; i++) evictEntityFromQuery(traitless[i], entity);
  freeEntity(ctx.entityIndex, entity);
  if (ctx.entitySubscribedInstances.size !== 0) clearEntitySubscriptions(ctx, entity);
  forgetEntity(ctx, entity);
}

function emitEntityDestroy(ctx: WorldContext, entity: Entity) {
  for (const sub of ctx.entityDestroySubscriptions) sub(entity);
}

/**
 * The notify phase of destroy. Every trait the entity holds tells its remove subscribers while
 * the entity still holds everything. Only a trait that has had a remove subscriber is looked at.
 * Hooks run under the defer scope, so what the entity holds stands still through it.
 */
function emitEntityRemovals(ctx: WorldContext, entity: Entity) {
  const observed = ctx.observedRemovals;
  const held = ctx.dyingHeld;
  for (let g = 0; g < observed.length; g++) {
    const traitsByBit = ctx.traitsByBit[g];
    for (let word = held[g] & observed[g]; word !== 0; word &= word - 1) {
      emitTraitRemoval(ctx, entity, traitsByBit[31 - Math.clz32(word & -word)]);
    }
  }
}

/** A machine, an identifier and a relation each remove their own trait from a dying entity. */
function removeSpecialDyingTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const kind = instance.trait[$internal].kind;
  if (kind === 'machine') removeMachineTrait(ctx, entity, instance.trait, true, undefined);
  else if (kind === 'identifier') removeDyingIdentifier(ctx, entity, instance);
  else removeDyingPairs(ctx, entity, instance);
}

/** @inline */
function finishDyingTraitRemoval(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  clearDyingTraitMembership(ctx, entity, instance);

  // Most traits have no query to leave, so the check stays here and the work is a call.
  if (
    instance.queries.length !== 0 ||
    instance.trackingQueries.length !== 0 ||
    instance.anchorRelations.length !== 0
  ) {
    reconcileDyingTraitQueries(ctx, entity, instance, undefined);
  }
}

/**
 * A destroyed entity leaves the batches of the tracking queries on what it held, without a second
 * removal event, and the queries that name it as a target go.
 */
function forgetEntity(ctx: WorldContext, entity: Entity) {
  const eid = getEntityId(entity);
  // The held words past the world's mask generations are left over from before a reset.
  const held = ctx.dyingHeld;
  for (let g = 0; g < ctx.entityMasks.length; g++) {
    const traits = ctx.traitsByBit[g];
    for (let word = held[g]; word !== 0; word &= word - 1) {
      const queries = traits[31 - Math.clz32(word & -word)].trackingQueries;
      for (let i = 0; i < queries.length; i++) evictEntityFromQuery(queries[i], entity);
    }
  }
  const targetQueries = ctx.targetQueries[eid >>> 10]?.[eid & 1023];
  if (targetQueries) dropTargetQueries(ctx, targetQueries, entity);
}
