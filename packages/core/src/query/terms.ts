import { ensureRemnant, leavesRemnant } from '../trait/remnant';
import { SparseSet } from '@koota/collections';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { isRelationPair } from '../relation/relation';
import type { Relation, RelationPair } from '../relation/types';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import { trait, createTraitDefinition } from '../trait/trait';
import type { TagTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { getTrackingType, isTrackingModifier, isWhereModifier } from './modifiers';
import { ensureTraitStamps } from '../trait/membership';
import { isModifier, resolveTargetQuery } from './query';
import type {
  EventType,
  Modifier,
  QueryInstance,
  ResolvedRelationFilter,
  TrackingGroup,
  WhereModifier,
} from './types';

export const IsExcluded: TagTrait = trait();

/**
 * Marks the archetypes that keep the rows of destroyed entities for their Removed readers. Every
 * other query excludes it.
 */
export const Destroyed: TagTrait = createTraitDefinition(
  Object.freeze({}),
  'trait',
  undefined,
  'table',
  true
) as TagTrait;

function resolveRelationFilter(
  pair: RelationPair,
  term: ResolvedRelationFilter['term']
): ResolvedRelationFilter {
  const targetQuery = pair.targetQuery;
  if (!targetQuery) {
    return {
      ...pair,
      term,
      resolvedTargetQuery: undefined,
      targetQueryMatches: undefined,
      stamps: null,
    };
  }

  return {
    ...pair,
    term,
    resolvedTargetQuery: resolveTargetQuery(targetQuery),
    targetQueryMatches: new SparseSet(),
    stamps: null,
  };
}

/** Adds a pair from a modifier as a relation filter. Its relation only needs to be registered. */
function addPairFilter(
  ctx: WorldContext,
  query: QueryInstance,
  pair: RelationPair,
  term: 2 | 3 | 4 | 5
): ResolvedRelationFilter {
  ensureTraitInstance(ctx, (pair.relation as Relation<Trait>)[$internal].trait);
  const filter = resolveRelationFilter(pair, term);
  ensureQueryFilters(query).pairs.push(filter);
  return filter;
}

/** The group for a tracking modifier's traits or for its pairs, created on first use. */
function ensureTrackingGroup(
  groups: TrackingGroup[],
  logic: 'and' | 'or',
  type: EventType,
  id: number,
  tracksPairs: boolean,
  remnant = false
): TrackingGroup {
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (
      group.type === type &&
      group.id === id &&
      group.logic === logic &&
      group.remnant === remnant &&
      (group.pairs !== null) === tracksPairs
    ) {
      return group;
    }
  }
  const group: TrackingGroup = {
    logic,
    type,
    id,
    bitmasks: [],
    pairs: tracksPairs ? [] : null,
    remnant,
  };
  groups.push(group);
  return group;
}

function addTrackingModifier(
  ctx: WorldContext,
  query: QueryInstance,
  modifier: Modifier,
  logic: 'and' | 'or',
  groups: TrackingGroup[]
): void {
  const trackingType = getTrackingType(modifier);
  if (!trackingType) return;

  const id = modifier.id;
  const pairs = modifier.pairs;

  if (pairs === null || modifier.traits.length !== 0) {
    let group: TrackingGroup | undefined;
    for (const trait of modifier.traits) {
      const instance = ensureTraitInstance(ctx, trait);
      // A Removed term on a plain trait reads its remnant, which an entity gains as it loses the
      // trait, so the term is the remnant being added.
      if (trackingType === 'remove' && leavesRemnant(trait)) {
        ensureTraitInstance(ctx, Destroyed);
        const remnant = ensureRemnant(ctx, instance);
        ensureTraitStamps(ctx, remnant);
        query.traitInstances.push(remnant);
        const remnants = (query.remnants ??= []);
        if (!remnants.includes(remnant)) remnants.push(remnant);
        const remnantGroup = ensureTrackingGroup(groups, logic, 'add', id, false, true);
        const genId = remnant.generationId;
        remnantGroup.bitmasks[genId] = (remnantGroup.bitmasks[genId] || 0) | remnant.bitflag;
        continue;
      }
      group ??= ensureTrackingGroup(groups, logic, trackingType, id, false);
      ensureTraitStamps(ctx, instance);
      query.traitInstances.push(instance);

      const genId = instance.generationId;
      group.bitmasks[genId] = (group.bitmasks[genId] || 0) | instance.bitflag;

      if (trackingType === 'change') ctx.trackingRevision++;
    }
  }

  if (pairs !== null) {
    const group = ensureTrackingGroup(groups, logic, trackingType, id, true);
    const tracked = group.pairs!;
    for (let i = 0; i < pairs.length; i++) {
      if (tracked.length === 32) {
        throw new Error(
          'Koota: [TRACKED_PAIRS] A tracking modifier tracks at most 32 relation pairs.'
        );
      }
      // A tracked pair matches on its events. It joins the relation filters for their list
      // membership and target query, and the relation's tracking list so a pair write reaches it.
      const filter = addPairFilter(ctx, query, pairs[i], 4);
      const instance = getTraitInstance(ctx.traitInstances, filter.relation[$internal].trait)!;
      // The relation keeps stamps too, so a destroyed entity that lost its pairs is found.
      ensureTraitStamps(ctx, instance);
      query.traitInstances.push(instance);
      tracked.push(filter);
    }
  }

  query.isTracking = true;
}

/** Folds a trait's bit into the query's flat mask table under the given term. */
function addMaskBits(masks: number[], genId: number, bits: number, term: 1 | 2 | 3) {
  let i = 0;
  while (i < masks.length && masks[i] !== genId) i += 4;
  if (i === masks.length) masks.push(genId, 0, 0, 0);
  masks[i + term] |= bits;
}

/** Allocate pair and or filters only when the static mask table cannot express them. */
function ensureQueryFilters(query: QueryInstance) {
  return (query.filters ??= {
    pairs: [],
    requiredValues: null,
    orValues: null,
    orMasks: null,
    not: [],
    tracking: null,
  });
}

/** A static or term can be satisfied by a held bit, a pair or a negated branch. */
function ensureOrFilters(query: QueryInstance) {
  const filters = ensureQueryFilters(query);
  filters.orMasks ??= [];
  return filters;
}

/** Bind a predicate to this world's trait store. */
function addValueFilter(
  ctx: WorldContext,
  query: QueryInstance,
  modifier: WhereModifier,
  or: boolean
) {
  const [trait, predicate] = modifier.inputs;
  const instance = ensureTraitInstance(ctx, trait);
  // A stamped trait reports its writes, which is how a write reaches the query.
  ensureTraitStamps(ctx, instance);
  const read = bindValueReader(ctx, instance);
  const test = (eid: number) => predicate(read(eid));
  const values = or
    ? (ensureOrFilters(query).orValues ??= [])
    : (ensureQueryFilters(query).requiredValues ??= []);
  values.push({ instance, test });
  return instance;
}

/** Reuse one complete record when reading a column-backed trait for a predicate. */
function bindValueReader(ctx: WorldContext, instance: TraitInstance) {
  const { get, getInto, type } = instance.trait[$internal];
  const { store } = instance;
  if (type !== 'soa') return (eid: number) => get(ctx, eid, store);
  let record: ReturnType<typeof get>;
  return (eid: number) => {
    if (record === undefined) record = get(ctx, eid, store);
    else getInto(ctx, eid, store, record);
    return record;
  };
}

/** Compile masks and filters and report whether spawn and destroy must visit this query. */
export function compileQueryTerms(ctx: WorldContext, query: QueryInstance): boolean {
  const parameters = query.parameters;
  // Static masks are assembled after registering the modifier dependencies.
  const required: TraitInstance[] = [];
  const forbidden: TraitInstance[] = [];
  const or: TraitInstance[] = [];
  const all = query.traitInstances;
  const masks = query.masks;

  for (let i = 0; i < parameters.length; i++) {
    const parameter = parameters[i];

    if (isIdentifierPair(parameter)) {
      (query.identifierFilters ??= []).push(parameter);
      required.push(ensureTraitInstance(ctx, parameter.identifier[$internal].trait));
      continue;
    }
    if (isIdentifier(parameter)) {
      required.push(ensureTraitInstance(ctx, parameter[$internal].trait));
      continue;
    }

    if (isRelationPair(parameter)) {
      // A wildcard pair is the relation's membership, which the required mask already checks.
      if (parameter.target !== '*')
        ensureQueryFilters(query).pairs.push(resolveRelationFilter(parameter, 1));
      const baseTrait = (parameter.relation as Relation<Trait>)[$internal].trait;
      required.push(ensureTraitInstance(ctx, baseTrait));
      continue;
    }

    if (isModifier(parameter)) {
      const traits = parameter.traits;
      const pairs = parameter.pairs;
      if (isWhereModifier(parameter)) {
        required.push(addValueFilter(ctx, query, parameter, false));
      } else if (parameter.type === 'not') {
        for (let j = 0; j < traits.length; j++) forbidden.push(ensureTraitInstance(ctx, traits[j]));
        if (pairs !== null)
          for (let j = 0; j < pairs.length; j++) addPairFilter(ctx, query, pairs[j], 2);
      } else if (parameter.type === 'or') {
        for (let j = 0; j < traits.length; j++) or.push(ensureTraitInstance(ctx, traits[j]));
        if (pairs !== null) {
          // An or pair can satisfy the or term alone, so the or bits are checked beside the pairs.
          ensureOrFilters(query);
          for (let j = 0; j < pairs.length; j++) addPairFilter(ctx, query, pairs[j], 3);
        }
        const nested = parameter.modifiers;
        if (nested !== null) {
          for (let j = 0; j < nested.length; j++) {
            const branch = nested[j];
            if (isWhereModifier(branch)) {
              all.push(addValueFilter(ctx, query, branch, true));
            } else if (branch.type === 'not') {
              ensureOrFilters(query);
              const masks: number[] = [];
              const pairs: ResolvedRelationFilter[] = [];
              for (const trait of branch.traits) {
                const instance = ensureTraitInstance(ctx, trait);
                all.push(instance);
                addMaskBits(masks, instance.generationId, instance.bitflag, 2);
              }
              if (branch.pairs !== null) {
                for (const pair of branch.pairs) pairs.push(addPairFilter(ctx, query, pair, 5));
              }
              query.filters!.not.push({ masks, pairs });
            } else if (isTrackingModifier(branch)) {
              addTrackingModifier(ctx, query, branch, 'or', query.trackingGroups);
            }
          }
        }
      } else if (isTrackingModifier(parameter)) {
        addTrackingModifier(ctx, query, parameter, 'and', query.trackingGroups);
      } else if (parameter.type === 'read') {
        // A read trait is required like the bare trait. A read Global is none of these traits.
        for (let j = 0; j < traits.length; j++) {
          required.push(ensureTraitInstance(ctx, traits[j]));
        }
      } else {
        for (let j = 0; j < traits.length; j++) ensureTraitInstance(ctx, traits[j]);
      }
    } else {
      const t = parameter as Trait;
      required.push(ensureTraitInstance(ctx, t));
    }
  }

  forbidden.push(ensureTraitInstance(ctx, IsExcluded));
  // The rows of destroyed entities are kept only for queries that read remnants.
  if (query.remnants === null && !required.some((instance) => instance.remnantLog !== null)) {
    forbidden.push(ensureTraitInstance(ctx, Destroyed));
  }

  const hasNegatedOr = query.filters !== null && query.filters.not.length !== 0;
  if (
    (or.length !== 0 || query.filters?.orMasks != null) &&
    query.trackingGroups.some((group) => group.logic === 'or')
  ) {
    const filters = ensureOrFilters(query);
    filters.tracking = query.trackingGroups.every((group) => group.logic === 'or') ? 'or' : 'and';
  }

  // A lone negated branch uses the ordinary exclusion masks and pair filters.
  if (
    query.filters?.not.length === 1 &&
    or.length === 0 &&
    !query.filters.tracking &&
    query.filters.orValues === null &&
    !query.filters.pairs.some((filter) => filter.term === 3)
  ) {
    masks.push(...query.filters.not[0].masks);
    for (const pair of query.filters.not[0].pairs) pair.term = 2;
    query.filters.orMasks = null;
    query.filters.not = [];
    if (query.filters.pairs.length === 0 && query.filters.requiredValues === null)
      query.filters = null;
  } else if (query.filters !== null && query.filters.not.length !== 0) {
    const filters = query.filters;
    // Single absent traits share a mask check with the positive alternatives.
    filters.not = filters.not.filter(({ masks, pairs }) => {
      const bits = masks[2];
      if (pairs.length !== 0 || masks.length !== 4 || (bits & (bits - 1)) !== 0) return true;
      addMaskBits(filters.orMasks!, masks[0], bits, 2);
      return false;
    });
  }

  for (let i = 0; i < required.length; i++) {
    all.push(required[i]);
    addMaskBits(masks, required[i].generationId, required[i].bitflag, 1);
  }
  for (let i = 0; i < forbidden.length; i++) {
    all.push(forbidden[i]);
    addMaskBits(masks, forbidden[i].generationId, forbidden[i].bitflag, 2);
  }
  const orMasks = query.filters?.orMasks;
  for (let i = 0; i < or.length; i++) {
    all.push(or[i]);
    addMaskBits(orMasks ?? masks, or[i].generationId, or[i].bitflag, 3);
  }

  // Spawn and destroy tell a query that an entity without traits can satisfy. Of the tracking
  // queries only one with tracked alternatives in an Or can be satisfied that way. Any other
  // tracking term needs the entity to hold, or have lost, what it names, which its stamps say.
  if (query.identifierFilters !== undefined) return false;
  if (query.isTracking) return query.filters?.tracking != null;
  return (orMasks == null || hasNegatedOr) && !hasPositiveMask(masks);
}

/** A required or or bit means a matching slot holds a live entity, since destroy clears every bit. */
export function hasPositiveMask(masks: number[]) {
  for (let i = 0; i < masks.length; i += 4) if (masks[i + 1] !== 0 || masks[i + 3] !== 0) return true;
  return false;
}
