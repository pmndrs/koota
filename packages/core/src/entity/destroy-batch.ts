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

/** World-wide observers must see every removal in order. */
export /* @inline */ function canReleaseRows(ctx: WorldContext) {
  return (
    ctx.entityDestroySubscriptions.size === 0 &&
    ctx.notQueries.length === 0 &&
    ctx.entitySubscribedInstances.size === 0
  );
}

/** Targets and observed or special sparse traits need individual removal. */
export /* @inline */ function canReleaseEntity(
  ctx: WorldContext,
  page: number,
  offset: number,
  checkSparse: boolean
) {
  return (
    !ctx.targetFlags[page]?.[offset] &&
    ctx.targetQueries[page]?.[offset] === undefined &&
    (!checkSparse || holdsQuietMembership(ctx, page, offset << 2))
  );
}

/** Versions signal a change since the last read. One increment covers a group with no reads. */
export /* @inline */ function invalidateTraits(archetype: Archetype) {
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
}

/**
 * Release rows from first to the end of each table when there are no hooks, query events or
 * dependents to process. Check every source table before releasing the first row.
 */
export function destroyArchetypeEntities(
  ctx: WorldContext,
  archetypes: Archetype[],
  first = 0
): boolean {
  if (!canReleaseRows(ctx)) return false;
  const loud = joinRemovalWords(ctx, 1) !== 0;
  const inspect = loud || ctx.targetFlags.length !== 0 || ctx.targetQueries.length !== 0;
  const kept = ctx.removalWords.length !== 0;
  for (let n = 0; n < archetypes.length; n++) {
    const archetype = archetypes[n];
    const entities = archetype.entities;
    if (entities.length <= first) continue;
    if (!isArchetypeQuiet(archetype)) return false;
    if (!inspect) continue;
    for (let i = first; i < entities.length; i++) {
      const eid = getEntityId(entities[i]);
      const pageId = eid >>> 10;
      const offset = eid & 1023;
      if (!canReleaseEntity(ctx, pageId, offset, loud)) return false;
    }
  }
  const graph = ctx.archetypes;
  const index = ctx.entityIndex;
  for (let n = 0; n < archetypes.length; n++) {
    const archetype = archetypes[n];
    const entities = archetype.entities;
    if (entities.length <= first) continue;
    invalidateTraits(archetype);
    for (let i = first; i < entities.length; i++) {
      const entity = entities[i];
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
