import { isArchetypeQuiet } from '../archetype/graph';
import { releaseRows } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { needsNotification } from '../command/settled';
import type { QuerySubscriptions } from '../query/types';
import { dropQuietMembership, holdsQuietMembership, joinRemovalWords } from '../trait/membership';
import type { WorldContext } from '../world/types';
import { freeEntity } from './entity-index';
import { getEntityId } from './handle';

/**
 * Entities that nobody is told about can be destroyed together. A world that is cleared drops
 * all of its state at once, and the entities of whole archetypes give up their rows in one step.
 */

/** A dependent query follows every event. A subscriber does unless it is already pending. */
function observesEach(ctx: WorldContext, subs: QuerySubscriptions | null): boolean {
  if (subs === null) return false;
  return !!subs.dependents?.length || needsNotification(ctx, subs.keys());
}

/**
 * Whether a world can be cleared without destroying its entities one by one. That holds when no
 * hook, subscriber or ordered view has to see an entity leave before the whole world is dropped.
 */
export function canBatchDestroy(ctx: WorldContext): boolean {
  if (
    ctx.entitySubscribedInstances.size !== 0 ||
    (ctx.entityDestroySubscriptions.size !== 0 &&
      needsNotification(ctx, ctx.entityDestroySubscriptions))
  ) {
    return false;
  }
  for (const query of ctx.queriesHashMap.values()) {
    if (
      observesEach(ctx, query.removeSubscriptions) ||
      (ctx.relations.length !== 0 && observesEach(ctx, query.addSubscriptions))
    ) {
      return false;
    }
  }
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait.id]!;
    if (instance.removeHook.count !== 0 && needsNotification(ctx, instance.removeHook.all)) {
      return false;
    }
    if (instance.orderedTraits !== undefined) return false;
    // The subscribers of a relation target are told of each entity that leaves.
    if (instance.subscribedShapes.length !== 0) return false;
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
 * Release every table, or the tail of one table, after checking for hooks and dependents.
 * Match individual destroys by freeing a tail backwards and whole queries forwards.
 */
export function destroyArchetypeEntities(
  ctx: WorldContext,
  archetypes: Archetype[],
  table?: number,
  first = 0
): boolean {
  if (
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
  const loud = joinRemovalWords(ctx, 1) !== 0;
  const kept = ctx.removalWords.length !== 0;
  const start = table ?? 0;
  const end = table === undefined ? archetypes.length : table + 1;
  for (let n = start; n < end; n++) {
    const archetype = archetypes[n];
    const entities = archetype.entities;
    if (entities.length <= first) continue;
    if (!isArchetypeQuiet(archetype)) return false;
    if (!targeted && !loud) continue;
    for (let i = first; i < entities.length; i++) {
      const eid = getEntityId(entities[i]);
      const pageId = eid >>> 10;
      const offset = eid & 1023;
      if (
        targetFlags[pageId]?.[offset] ||
        targetQueries[pageId]?.[offset] !== undefined ||
        (loud && !holdsQuietMembership(ctx, ctx.removalWords, pageId, offset << 2))
      ) {
        return false;
      }
    }
  }
  const graph = ctx.archetypes;
  const index = ctx.entityIndex;
  const step = table === undefined ? 1 : -1;
  for (let n = start; n < end; n++) {
    const archetype = archetypes[n];
    const entities = archetype.entities;
    if (entities.length <= first) continue;
    const instances = archetype.instances;
    for (let i = 0; i < instances.length; i++) instances[i].version++;
    const stop = table === undefined ? entities.length : first - 1;
    for (let i = table === undefined ? first : entities.length - 1; i !== stop; i += step) {
      const entity = entities[i];
      if (kept) {
        const eid = getEntityId(entity);
        dropQuietMembership(ctx, entity, eid >>> 10, (eid & 1023) << 2);
      }
      freeEntity(index, entity);
    }
    releaseRows(graph, archetype, first);
  }
  return true;
}
