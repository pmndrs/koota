import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { hasIdentifier } from '../identifier/lookup';
import type { IdentifierPair } from '../identifier/types';
import { hasRelationPair, hasRelationTargetInSet } from '../relation/targets';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type {
  OrGroup,
  QueryInstance,
  ResolvedRelationFilter,
  TrackingGroup,
  ValueFilter,
} from './types';

export function matchesQuery(ctx: WorldContext, query: QueryInstance, entity: Entity): boolean {
  if (
    query.identifierFilters !== undefined &&
    !matchesIdentifiers(ctx, entity, query.identifierFilters)
  ) {
    return false;
  }
  return matchesQueryMasks(query.masks, ctx.entityMasks, getEntityId(entity));
}

export function matchesQueryMasks(masks: number[], entityMasks: Uint32Array[][], eid: number) {
  if (masks.length === 0) return false;
  return matchesStaticMasks(masks, entityMasks, eid >>> 10, (eid & 1023) << 2);
}

/** Whether the query requires this trait on every matching row. */
export function requiresTrait(masks: number[], instance: TraitInstance): boolean {
  for (let i = 0; i < masks.length; i += 4) {
    if (masks[i] === instance.generationId && (masks[i + 1] & instance.bitflag) !== 0) return true;
  }
  return false;
}

/** Tests the required, forbidden and alternative bits in a single membership word. */
export /* @inline @pure */ function matchesMaskWord(
  word: number,
  required: number,
  forbidden: number,
  or: number
) {
  return (
    (word & required) === required && (word & forbidden) === 0 && (or === 0 || (word & or) !== 0)
  );
}

/** All required bits, no forbidden bits, and any Or bit across generations. */
export /* @inline @pure */ function matchesStaticMasks(
  masks: number[],
  entityMasks: Uint32Array[][],
  pageId: number,
  slot: number
): boolean {
  let hasOr = false;
  let orMatched = false;
  for (let i = 0; i < masks.length; i += 4) {
    const required = masks[i + 1];
    const forbidden = masks[i + 2];
    const entityMask = entityMasks[masks[i]][pageId][slot];

    if ((entityMask & forbidden) !== 0) return false;
    if ((entityMask & required) !== required) return false;
    const or = masks[i + 3];
    if (or !== 0) {
      hasOr = true;
      if ((entityMask & or) !== 0) orMatched = true;
    }
  }
  return !hasOr || orMatched;
}

export function matchesIdentifiers(
  ctx: WorldContext,
  entity: Entity,
  pairs: IdentifierPair[]
): boolean {
  for (let i = 0; i < pairs.length; i++) {
    if (!hasIdentifier(ctx, entity, pairs[i])) return false;
  }
  return true;
}

export function matchesQueryWithFilters(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity
): boolean {
  return matchesQuery(ctx, query, entity) && matchesQueryFilters(ctx, query, entity);
}

/** Required and forbidden pairs apply to the whole query. Each Or chooses its own branch. */
export function matchesQueryFilters(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  staticGroupsChecked = false
): boolean {
  const filters = query.filters!;
  if (filters.keepStaticMatches && !isEntityAlive(ctx.entityIndex, entity)) return false;
  for (let i = 0; i < filters.pairs.length; i++) {
    const pair = filters.pairs[i];
    if (pair.term <= 2 && hasFilterPair(ctx, entity, pair) !== (pair.term === 1)) return false;
  }

  const eid = getEntityId(entity);
  const required = filters.requiredValues;
  if (required !== null && !matchesRequiredValues(required, eid)) return false;
  const groups = filters.orGroups;
  for (let i = 0; i < groups.length; i++) {
    if (staticGroupsChecked && groups[i].tracking.length === 0) continue;
    if (!matchesOrGroup(ctx, groups[i], entity, eid)) return false;
  }
  return true;
}

export function matchesOrGroup(ctx: WorldContext, group: OrGroup, entity: Entity, eid: number) {
  if (matchesOrMasks(ctx, group.masks, eid)) return true;
  for (let i = 0; i < group.tracking.length; i++) {
    if (matchesTrackingBranch(group.tracking[i], eid)) return true;
  }
  for (let i = 0; i < group.pairs.length; i++) {
    if (hasFilterPair(ctx, entity, group.pairs[i])) return true;
  }
  if (group.values.length && matchesOrValues(group.values, eid)) return true;
  return group.not.length !== 0 && matchesNegatedBranch(ctx, group.not, entity);
}

function matchesTrackingBranch(branch: TrackingGroup[], eid: number) {
  for (let i = 0; i < branch.length; i++) {
    const group = branch[i];
    if (!matchesAllTrackers(group.trackers, group.bitmasks, eid)) return false;
  }
  return true;
}

/** Every tracked bit of the group has fired for the entity. */
export function matchesAllTrackers(
  trackers: Uint32Array[][],
  bitmasks: (number | undefined)[],
  eid: number
): boolean {
  for (let genId = 0; genId < bitmasks.length; genId++) {
    const mask = bitmasks[genId];
    if (!mask) continue;
    if ((trackers[genId][eid >>> 10][eid & 1023] & mask) !== mask) return false;
  }
  return true;
}

function matchesRequiredValues(values: ValueFilter[], eid: number) {
  for (let i = 0; i < values.length; i++) if (!values[i].test(eid)) return false;
  return true;
}

function matchesOrValues(values: ValueFilter[], eid: number) {
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  for (let i = 0; i < values.length; i++) {
    const { instance, test } = values[i];
    if ((instance.masks[pageId][slot] & instance.bitflag) !== 0 && test(eid)) return true;
  }
  return false;
}

function matchesNegatedBranch(ctx: WorldContext, branches: OrGroup['not'], entity: Entity) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  for (let i = 0; i < branches.length; i++) {
    const branch = branches[i];
    if (hasForbiddenTrait(ctx, branch.masks, pageId, slot)) continue;
    let held = false;
    for (let j = 0; j < branch.pairs.length; j++) {
      if (hasFilterPair(ctx, entity, branch.pairs[j])) {
        held = true;
        break;
      }
    }
    if (!held) return true;
  }
  return false;
}

/** A negated branch fails as soon as one of its traits is present. */
function hasForbiddenTrait(ctx: WorldContext, masks: number[], pageId: number, slot: number) {
  for (let i = 0; i < masks.length; i += 4) {
    if ((ctx.entityMasks[masks[i]][pageId][slot] & masks[i + 2]) !== 0) return true;
  }
  return false;
}

/** The entity holds the filter's pair. */
export /* @inline @pure */ function hasFilterPair(
  ctx: WorldContext,
  entity: Entity,
  filter: ResolvedRelationFilter
): boolean {
  const matches = filter.targetQueryMatches;
  return matches !== undefined
    ? hasRelationTargetInSet(ctx, filter.relation, entity, matches)
    : hasRelationPair(ctx, entity, filter);
}

/** A mask-only alternative survives into the next tracking batch while its entity is alive. */
export function matchesLiveOrMasks(ctx: WorldContext, query: QueryInstance, entity: Entity) {
  return (
    isEntityAlive(ctx.entityIndex, entity) &&
    matchesOrMasks(ctx, query.filters!.orGroups[0].masks, getEntityId(entity))
  );
}

/** Any held positive bit or absent negative bit satisfies the disjunction. */
function matchesOrMasks(ctx: WorldContext, orMasks: number[], eid: number) {
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  for (let i = 0; i < orMasks.length; i += 4) {
    const held = ctx.entityMasks[orMasks[i]][pageId][slot];
    const absent = orMasks[i + 2];
    if ((held & orMasks[i + 3]) !== 0 || (held & absent) !== absent) return true;
  }
  return false;
}
