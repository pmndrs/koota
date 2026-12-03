import { getEntityId } from '../entity/handle';
import { sharedAllocator } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { RelationTarget, RelationTargetPages } from './types';

/** Entity methods and world methods read the same page. Isolated worlds own theirs locally. */
export function createTargetPage(ctx: WorldContext, instance: TraitInstance, pageId: number) {
  const page: (Entity | Entity[] | undefined)[] = [];
  (instance.relationTargets ??= [])[pageId] = page;
  if (ctx.entityIndex.allocator === sharedAllocator) {
    const def = instance.trait[$internal].relation![$internal];
    (def.sharedTargets ??= [])[pageId] = page;
    def.sharedTargetPageCount++;
  }
  return page;
}

/** Unpublish shared targets before their ids can be leased again. */
export function releaseWorldTargetPages(ctx: WorldContext) {
  for (const relation of ctx.relations) {
    const def = relation[$internal];
    const instance = ctx.traitInstances[def.trait.id]!;
    if (ctx.entityIndex.allocator === sharedAllocator && instance.relationTargets !== undefined) {
      const pageIds = Object.keys(instance.relationTargets);
      def.sharedTargetPageCount -= pageIds.length;
      if (def.sharedTargetPageCount === 0) {
        def.sharedTargets = undefined;
      } else {
        const pages = def.sharedTargets!;
        for (const pageId of pageIds) pages[Number(pageId)] = undefined;
      }
    }
    // A held view can keep this instance alive after the world drops the graph.
    instance.relationTargets = undefined;
    instance.relationSourcesByTarget = undefined;
    instance.relationSlots = undefined;
  }
}

export /* @inline @pure */ function firstTargetInPages(
  pages: RelationTargetPages | undefined,
  entity: Entity
): Entity | undefined {
  const eid = getEntityId(entity);
  const entry = pages?.[eid >>> 10]?.[eid & 1023];
  return typeof entry === 'number' ? entry : entry?.[0];
}

export /* @inline @pure */ function hasTargetInPages(
  pages: RelationTargetPages | undefined,
  entity: Entity,
  target: RelationTarget,
  exclusive: boolean
): boolean {
  const eid = getEntityId(entity);
  const entry = pages?.[eid >>> 10]?.[eid & 1023];
  if (entry === undefined) return false;
  if (exclusive) return target === '*' || entry === target;
  const targets = entry as Entity[];
  return target === '*' ? targets.length !== 0 : targets.includes(target);
}
