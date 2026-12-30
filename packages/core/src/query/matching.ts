import { getMatchWords } from '../archetype/rows';
import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { hasIdentifier } from '../identifier/lookup';
import type { IdentifierPair } from '../identifier/types';
import { hasRelationPair, hasRelationTargetInSet } from '../relation/targets';
import { holdsTrait, readStamp } from '../trait/membership';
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
  const eid = getEntityId(entity);
  return matchesQueryMasks(query.masks, ctx.entityMasks, getMatchWords(ctx.archetypes, eid), eid);
}

export function matchesQueryMasks(
  masks: number[],
  entityMasks: Uint32Array[][],
  words: number[],
  eid: number
) {
  if (masks.length === 0) return false;
  return matchesStaticMasks(masks, entityMasks, words, eid >>> 10, (eid & 1023) << 2);
}

/**
 * The traits an entity holds in one mask generation. Those stored by entity id are its own bits
 * and the table traits are the words of its archetype.
 */
export /* @inline @pure */ function readHeld(
  entityMasks: Uint32Array[][],
  words: number[],
  generation: number,
  pageId: number,
  slot: number
): number {
  return entityMasks[generation][pageId][slot] | (generation < words.length ? words[generation] : 0);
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
  words: number[],
  pageId: number,
  slot: number
): boolean {
  let hasOr = false;
  let orMatched = false;
  for (let i = 0; i < masks.length; i += 4) {
    const required = masks[i + 1];
    const forbidden = masks[i + 2];
    const or = masks[i + 3];
    const entityMask = readHeld(entityMasks, words, masks[i], pageId, slot);

    if (forbidden !== 0 && (entityMask & forbidden) !== 0) return false;
    if (required !== 0 && (entityMask & required) !== required) return false;
    if (or !== 0) {
      hasOr = true;
      if ((entityMask & or) !== 0) orMatched = true;
    }
  }
  return !hasOr || orMatched;
}

/**
 * Compares whether an entity matches now versus before a change in a single pass over the query
 * masks, reading each held mask word once. Returns 1 if entered, -1 if exited, 0 if unchanged.
 */
export function diffQueryMasks(
  masks: number[],
  entityMasks: Uint32Array[][],
  words: number[],
  eid: number,
  flips: number[] | null,
  generation: number,
  bit: number
): number {
  if (masks.length === 0) return 0;
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  let nowOk = true;
  let beforeOk = true;
  let hasOr = false;
  let nowOr = false;
  let beforeOr = false;
  for (let i = 0; i < masks.length; i += 4) {
    const g = masks[i];
    const req = masks[i + 1];
    const forb = masks[i + 2];
    const or = masks[i + 3];
    const held = readHeld(entityMasks, words, g, pageId, slot);
    const flipped = flips !== null ? flips[g] | 0 : g === generation ? bit : 0;
    const prev = held ^ flipped;
    if (nowOk) {
      if ((held & forb) !== 0 || (held & req) !== req) nowOk = false;
      else if (or !== 0 && (held & or) !== 0) nowOr = true;
    }
    if (beforeOk) {
      if ((prev & forb) !== 0 || (prev & req) !== req) beforeOk = false;
      else if (or !== 0 && (prev & or) !== 0) beforeOr = true;
    }
    if (!nowOk && !beforeOk) return 0;
    if (or !== 0) hasOr = true;
  }
  const matchesNow = nowOk && (!hasOr || nowOr);
  const matchesPrev = beforeOk && (!hasOr || beforeOr);
  return matchesNow === matchesPrev ? 0 : matchesNow ? 1 : -1;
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

/**
 * The filters the static mask table cannot express. Required and forbidden pairs and required
 * values apply to the whole query. Each Or is a group of its own, and one alternative of every
 * group must hold. A tracked alternative is read against the count a tracking query gives.
 */
export function matchesQueryFilters(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  since = 0
): boolean {
  const filters = query.filters!;
  // Static alternatives cannot keep dead entities alive in later tracking batches.
  if (filters.keepStaticMatches && !isEntityAlive(ctx.entityIndex, entity)) return false;
  const pairs = filters.pairs;
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    if (pair.term <= 2 && hasFilterPair(ctx, entity, pair) !== (pair.term === 1)) return false;
  }

  const eid = getEntityId(entity);
  const required = filters.requiredValues;
  if (required !== null && !matchesRequiredValues(required, eid)) return false;
  const groups = filters.orGroups;
  if (groups.length === 0) return true;
  const words = getMatchWords(ctx.archetypes, eid);
  for (let i = 0; i < groups.length; i++) {
    if (!matchesOrGroup(ctx, groups[i], entity, eid, words, since)) return false;
  }
  return true;
}

/** One alternative of the group holds for the entity. */
export function matchesOrGroup(
  ctx: WorldContext,
  group: OrGroup,
  entity: Entity,
  eid: number,
  words: number[],
  since: number
): boolean {
  if (matchesOrMasks(ctx, group.masks, words, eid)) return true;
  const tracking = group.tracking;
  for (let i = 0; i < tracking.length; i++) {
    if (matchesTrackingBranch(ctx, tracking[i], entity, eid, since)) return true;
  }
  const pairs = group.pairs;
  for (let i = 0; i < pairs.length; i++) {
    if (hasFilterPair(ctx, entity, pairs[i])) return true;
  }
  if (group.values.length !== 0 && matchesOrValues(ctx, group.values, eid)) return true;
  const branches = group.not;
  for (let i = 0; i < branches.length; i++) {
    const branch = branches[i];
    if (hasForbiddenTrait(ctx, branch.masks, words, eid)) continue;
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

/** A tracked alternative lists the groups of one modifier, and every one of them must hold. */
function matchesTrackingBranch(
  ctx: WorldContext,
  branch: TrackingGroup[],
  entity: Entity,
  eid: number,
  since: number
) {
  for (let i = 0; i < branch.length; i++) {
    if (!matchesTrackingGroup(ctx, branch[i], entity, eid, since)) return false;
  }
  return true;
}

/**
 * Every trait or pair of the group is held and has its event after the count. Added reads when
 * it was gained and Changed when it was gained or written. Removed reads when the loss tag was
 * gained, and holds only while the trait it stands for is still away.
 */
export function matchesTrackingGroup(
  ctx: WorldContext,
  group: TrackingGroup,
  entity: Entity,
  eid: number,
  since: number
): boolean {
  const { bitmasks, pairs, type } = group;
  if (since < group.from) since = group.from;
  if (pairs !== null) {
    for (let p = 0; p < pairs.length; p++) {
      const stamps = pairs[p].stamps;
      if (stamps === null || !hasFilterPair(ctx, entity, pairs[p])) return false;
      if (readStamp(stamps, eid) <= since) return false;
    }
    return true;
  }
  for (let g = 0; g < bitmasks.length; g++) {
    for (let bits = bitmasks[g] ?? 0; bits !== 0; bits &= bits - 1) {
      const instance = ctx.traitsByBit[g][31 - Math.clz32(bits & -bits)];
      const stamps = type === 'add' ? instance.addedStamps : instance.changedStamps;
      if (stamps === null || !holdsTrait(ctx, eid, instance)) return false;
      if (readStamp(stamps, eid) <= since) return false;
      if (instance.lossOf !== null && holdsTrait(ctx, eid, instance.lossOf)) return false;
    }
  }
  return true;
}

function matchesRequiredValues(values: ValueFilter[], eid: number) {
  for (let i = 0; i < values.length; i++) if (!values[i].test(eid)) return false;
  return true;
}

/** An alternative on a value is met by an entity that holds the trait and passes its test. */
function matchesOrValues(ctx: WorldContext, values: ValueFilter[], eid: number) {
  for (let i = 0; i < values.length; i++) {
    const { instance, test } = values[i];
    if (holdsTrait(ctx, eid, instance) && test(eid)) return true;
  }
  return false;
}

/** A negated branch fails as soon as one of its traits is present. */
function hasForbiddenTrait(ctx: WorldContext, masks: number[], words: number[], eid: number) {
  for (let i = 0; i < masks.length; i += 4) {
    const held = readHeld(ctx.entityMasks, words, masks[i], eid >>> 10, (eid & 1023) << 2);
    if ((held & masks[i + 2]) !== 0) return true;
  }
  return false;
}

/** The entity holds the filter's pair. A dying entity answers until its pairs are cleared. */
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

/** Any held positive bit or absent negative bit satisfies the disjunction. */
function matchesOrMasks(ctx: WorldContext, orMasks: number[], words: number[], eid: number) {
  for (let i = 0; i < orMasks.length; i += 4) {
    const held = readHeld(ctx.entityMasks, words, orMasks[i], eid >>> 10, (eid & 1023) << 2);
    const absent = orMasks[i + 2];
    if ((held & orMasks[i + 3]) !== 0 || (held & absent) !== absent) return true;
  }
  return false;
}
