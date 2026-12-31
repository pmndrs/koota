import { sharedAllocator } from '../entity/page-allocator';
import { createSlotPage, setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { RelationTarget, RelationTargetPage, RelationTargetPages } from './types';

/**
 * The empty slot of an exclusive relation. No entity has this handle, since the last page of ids is
 * never leased. A page of handles therefore holds integers only and every slot is read as it is, by
 * Koota and by a walk. It becomes undefined where a method promises that, in firstTargetInPages.
 */
export const NO_TARGET = -1 as Entity;

/** The slot of an entity in an exclusive relation, which is its target or NO_TARGET. */
export /* @inline @pure */ function readTarget(
  pages: RelationTargetPages | undefined,
  entity: Entity
): Entity {
  const page = pages?.[(entity << 8) >>> 18] as Int32Array | undefined;
  return page === undefined ? NO_TARGET : (page[entity & 1023] as Entity);
}

/** The target of an entity that is known to hold the exclusive relation. */
export /* @inline @pure */ function readHeldTarget(pages: Int32Array[], entity: Entity): Entity {
  return pages[(entity << 8) >>> 18][entity & 1023] as Entity;
}

/** The slot of an entity in any other relation, which is the list of its targets or nothing. */
export /* @inline @pure */ function readTargetList(
  pages: RelationTargetPages | undefined,
  entity: Entity
): Entity[] | undefined {
  const page = pages?.[(entity << 8) >>> 18] as (Entity[] | undefined)[] | undefined;
  return page === undefined ? undefined : page[entity & 1023];
}

/**
 * Puts a live target into a slot of an exclusive relation and returns what the slot held. This and
 * clearTarget keep the count of the pairs.
 */
export /* @inline */ function putTarget(
  instance: TraitInstance,
  page: RelationTargetPage,
  offset: number,
  target: Entity
): Entity {
  const held = (page as Int32Array)[offset] as Entity;
  if (held === NO_TARGET) instance.activePairs++;
  (page as Int32Array)[offset] = target;
  return held;
}

/** Empties a slot of an exclusive relation that holds a target. */
export /* @inline */ function clearTarget(
  instance: TraitInstance,
  page: RelationTargetPage,
  offset: number
) {
  (page as Int32Array)[offset] = NO_TARGET;
  instance.activePairs--;
}

const EMPTY_TARGET_PAGE = new Int32Array(1024).fill(NO_TARGET);
// Filled, so V8 sees the same kind of array as in a page with lists.
const EMPTY_LIST_PAGE: undefined[] = new Array(1024).fill(undefined);

/** What a walk reads for entities on a page of ids that holds no pair of the relation yet. */
export function emptyTargetPage(instance: TraitInstance): RelationTargetPage {
  return instance.context.relation![$internal].exclusive ? EMPTY_TARGET_PAGE : EMPTY_LIST_PAGE;
}

/** Entity methods and world methods read the same page. Isolated worlds own theirs locally. */
export function createTargetPage(ctx: WorldContext, instance: TraitInstance, pageId: number) {
  const def = instance.trait[$internal].relation![$internal];
  const page: RelationTargetPage = def.exclusive
    ? new Int32Array(1024).fill(NO_TARGET)
    : createSlotPage<Entity[]>();
  setPage((instance.relationTargets ??= []), pageId, page);
  if (ctx.entityIndex.allocator === sharedAllocator) {
    setPage((def.sharedTargets ??= []), pageId, page);
    def.sharedTargetPageCount++;
  }
  return page;
}

/** Unpublish shared targets before their ids can be leased again. */
export function releaseWorldTargetPages(ctx: WorldContext) {
  for (const instance of ctx.relations) {
    const def = instance.trait[$internal].relation![$internal];
    if (ctx.entityIndex.allocator === sharedAllocator && instance.relationTargets !== undefined) {
      const own = instance.relationTargets;
      const pages = def.sharedTargets!;
      for (let pageId = 0; pageId < own.length; pageId++) {
        if (own[pageId] === undefined) continue;
        pages[pageId] = undefined;
        def.sharedTargetPageCount--;
      }
      if (def.sharedTargetPageCount === 0) def.sharedTargets = undefined;
    }
    // A held view can keep this instance alive after the world drops the graph.
    instance.relationTargets = undefined;
    instance.relationSourcesByTarget = undefined;
    instance.relationSlots = undefined;
    instance.lastFlaggedId = -1;
    instance.activePairs = 0;
  }
}

export /* @inline @pure */ function firstTargetInPages(
  pages: RelationTargetPages | undefined,
  entity: Entity,
  exclusive: boolean
): Entity | undefined {
  if (!exclusive) return readTargetList(pages, entity)?.[0];
  const target = readTarget(pages, entity);
  return target === NO_TARGET ? undefined : target;
}

export /* @inline @pure */ function hasTargetInPages(
  pages: RelationTargetPages | undefined,
  entity: Entity,
  target: RelationTarget,
  exclusive: boolean
): boolean {
  const page = pages?.[(entity << 8) >>> 18];
  if (page === undefined) return false;
  if (exclusive) {
    const held = (page as Int32Array)[entity & 1023];
    return held !== NO_TARGET && (target === '*' || held === target);
  }
  const targets = (page as (Entity[] | undefined)[])[entity & 1023];
  if (targets === undefined) return false;
  return target === '*' ? targets.length !== 0 : targets.includes(target);
}
