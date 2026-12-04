import { getMatchWords } from '../archetype/rows';
import { isEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { hasIdentifier } from '../identifier/lookup';
import type { IdentifierPair } from '../identifier/types';
import { hasRelationPair, hasRelationTargetInSet } from '../relation/targets';
import { holdsTrait } from '../trait/membership';
import type { WorldContext } from '../world/types';
import type { QueryInstance, ResolvedRelationFilter, ValueFilter } from './types';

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

/**
 * Whether an entity matched before a change, which is what it holds now with the changed bits
 * flipped back. A move of several traits brings its flips by mask generation. A change of one
 * trait names its generation and bit.
 */
export function matchesBefore(
  masks: number[],
  entityMasks: Uint32Array[][],
  words: number[],
  eid: number,
  flips: number[] | null,
  generation: number,
  bit: number
): boolean {
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  let hasOr = false;
  let orMatched = false;
  for (let i = 0; i < masks.length; i += 4) {
    const g = masks[i];
    const flipped = flips !== null ? flips[g] | 0 : g === generation ? bit : 0;
    const held = readHeld(entityMasks, words, g, pageId, slot) ^ flipped;
    if ((held & masks[i + 2]) !== 0) return false;
    if ((held & masks[i + 1]) !== masks[i + 1]) return false;
    const or = masks[i + 3];
    if (or !== 0) {
      hasOr = true;
      if ((held & or) !== 0) orMatched = true;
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

/**
 * The entity satisfies every relation filter of the query, read from the targets it keeps. A
 * required pair must be held and a forbidden pair must not. Or traits, pairs and negated branches
 * share one disjunction. A matching tracked alternative can satisfy that disjunction too.
 */
export function matchesQueryFilters(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  orMatched = false
): boolean {
  const orFilters = query.filters!;
  const filters = orFilters.pairs;
  let or = orMatched || orFilters.orMasks === null;
  // A static alternative cannot keep a dead entity in a later tracking batch.
  if (!or && orFilters.tracking === 'or' && !isEntityAlive(ctx.entityIndex, entity)) return false;
  for (let i = 0; i < filters.length; i++) {
    const filter = filters[i];
    if (filter.term >= 4 || (or && filter.term === 3)) continue;
    const held = hasFilterPair(ctx, entity, filter);
    if (filter.term === 3) {
      if (held) or = true;
    } else if (held !== (filter.term === 1)) {
      return false;
    }
  }

  const eid = getEntityId(entity);
  const required = orFilters.requiredValues;
  if (required !== null && !matchesRequiredValues(required, eid)) return false;
  if (or) return true;
  const words = getMatchWords(ctx.archetypes, eid);
  if (matchesOrMasks(ctx, orFilters.orMasks!, words, eid)) return true;
  const values = orFilters.orValues;
  if (values !== null && matchesOrValues(ctx, values, eid)) return true;
  const branches = orFilters.not;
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

/** Any held positive bit or absent negative bit satisfies the disjunction. */
function matchesOrMasks(ctx: WorldContext, orMasks: number[], words: number[], eid: number) {
  for (let i = 0; i < orMasks.length; i += 4) {
    const held = readHeld(ctx.entityMasks, words, orMasks[i], eid >>> 10, (eid & 1023) << 2);
    const absent = orMasks[i + 2];
    if ((held & orMasks[i + 3]) !== 0 || (held & absent) !== absent) return true;
  }
  return false;
}
