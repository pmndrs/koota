import { $internal } from '../internal';
import { isArchetypeQuiet } from '../archetype/graph';
import { releaseRows } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { needsNotification } from '../command/settled';
import type { QuerySubscriptions } from '../query/types';
import {
  dropQuietMembership,
  getMembershipLoudness,
  holdsQuietMembership,
} from '../trait/membership';
import type { WorldContext } from '../world/types';
import { freeEntity } from './entity-index';
import { getEntityId } from './handle';

/**
 * Entities that nobody is told about can be destroyed together. A world that is cleared drops
 * all of its state at once, and the entities of whole archetypes give up their rows in one step.
 */

/** A dependent query follows every event. A subscriber does unless it is already pending. */
function observesEach(subs: QuerySubscriptions | null): boolean {
  if (subs === null) return false;
  return !!subs.dependents?.length || needsNotification(subs.keys());
}

/**
 * Whether a world can be cleared without destroying its entities one by one. That holds when no
 * hook, subscriber or ordered view has to see an entity leave before the whole world is dropped.
 */
export function canBatchDestroy(ctx: WorldContext): boolean {
  if (
    ctx.entitySubscribedInstances.size !== 0 ||
    (ctx.entityDestroySubscriptions.size !== 0 && needsNotification(ctx.entityDestroySubscriptions))
  ) {
    return false;
  }
  for (const query of ctx.queriesHashMap.values()) {
    if (
      observesEach(query.removeSubscriptions) ||
      (ctx.relations.length !== 0 && observesEach(query.addSubscriptions))
    ) {
      return false;
    }
  }
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait[$internal].id]!;
    if (instance.removeHook.count !== 0 && needsNotification(instance.removeHook.all)) return false;
    if (instance.orderedTraits !== undefined) return false;
    if (instance.relationFilterHooks !== null && instance.relationFilterHooks.size !== 0) {
      return false;
    }
    if (
      instance.machine !== undefined &&
      (instance.machine.subscribers.size !== 0 || instance.machine.byEntity.size !== 0)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * The destroy of every entity of some archetypes at once. It applies under the conditions of the
 * quiet destroy of one entity, held for all of them: nothing is waiting to settle, nobody is told
 * of a destroy, no entity was ever the target of a pair or anchors a query, and each holds only
 * plain traits nobody listens to. Then every archetype lets go of its rows in one step, and each
 * entity gives up its id and what it holds by entity id. Returns false, having changed nothing,
 * when any of that does not hold.
 */
export function destroyArchetypeEntities(ctx: WorldContext, archetypes: Archetype[]): boolean {
  if (
    ctx.deferDepth !== 0 ||
    ctx.unsettled ||
    ctx.entityDestroySubscriptions.size !== 0 ||
    ctx.notQueries.length !== 0 ||
    ctx.entitySubscribedInstances.size !== 0
  ) {
    return false;
  }
  const { targetFlags, targetQueries } = ctx;
  // A world where no entity was ever a target and nothing loud is kept by entity id has no
  // entity to ask.
  const targeted = targetFlags.length !== 0 || targetQueries.length !== 0;
  const loudness = getMembershipLoudness(ctx);
  for (let n = 0; n < archetypes.length; n++) {
    const archetype = archetypes[n];
    const entities = archetype.entities;
    if (entities.length === 0) continue;
    if (!isArchetypeQuiet(archetype)) return false;
    if (!targeted && loudness !== 2) continue;
    for (let i = 0; i < entities.length; i++) {
      const eid = getEntityId(entities[i]);
      const pageId = eid >>> 10;
      const offset = eid & 1023;
      if (
        targetFlags[pageId]?.[offset] ||
        targetQueries[pageId]?.[offset] !== undefined ||
        (loudness === 2 && !holdsQuietMembership(ctx, pageId, offset << 2))
      ) {
        return false;
      }
    }
  }
  const graph = ctx.archetypes;
  const index = ctx.entityIndex;
  for (let n = 0; n < archetypes.length; n++) {
    const archetype = archetypes[n];
    const entities = archetype.entities;
    if (entities.length === 0) continue;
    const instances = archetype.instances;
    for (let i = 0; i < instances.length; i++) instances[i].version++;
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (loudness !== 0) {
        const eid = getEntityId(entity);
        dropQuietMembership(ctx, eid, eid >>> 10, (eid & 1023) << 2);
      }
      freeEntity(index, entity);
    }
    releaseRows(graph, archetype);
  }
  return true;
}
