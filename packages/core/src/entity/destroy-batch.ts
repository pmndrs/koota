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
    const instance = ctx.traitInstances[trait.id]!;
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
 * Release rows from first to the end of each table when there are no hooks, query events or
 * dependents to process. Free handles in the same order as individual destroys. A partial
 * destroy starts at the last row and a full destroy starts at the first.
 */
export function destroyArchetypeEntities(
  ctx: WorldContext,
  archetypes: Archetype[],
  first = 0,
  lastFirst = false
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
  for (let n = 0; n < archetypes.length; n++) {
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
        (loud && !holdsQuietMembership(ctx, pageId, offset << 2))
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
    if (entities.length <= first) continue;
    const instances = archetype.instances;
    for (let i = 0; i < instances.length; i++) instances[i].version++;
    const last = entities.length - 1;
    for (let i = first; i <= last; i++) {
      const entity = entities[lastFirst ? first + last - i : i];
      if (kept) {
        const eid = getEntityId(entity);
        dropQuietMembership(ctx, eid, eid >>> 10, (eid & 1023) << 2);
      }
      freeEntity(index, entity);
    }
    releaseRows(graph, archetype, first);
  }
  return true;
}
