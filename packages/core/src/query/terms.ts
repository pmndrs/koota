import { SparseSet } from '@koota/collections';
import { getMatchWords } from '../archetype/rows';
import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { assertRelationCalled, isRelationPair } from '../relation/relation';
import type { Relation, RelationPair } from '../relation/types';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import { trait } from '../trait/trait';
import type { TagTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { matchesMaskWord, readHeld } from './matching';
import { addEntityToQuery, removeEntityFromQuery } from './membership';
import { getTrackingType, isTrackingModifier, isWhereModifier } from './modifiers';
import { isModifier, resolveTargetQuery } from './query';
import type {
  Modifier,
  OrGroup,
  QueryInstance,
  ResolvedRelationFilter,
  TrackingGroup,
  ValueFilter,
  WhereModifier,
} from './types';

// Every query excludes it. In tables it leaves out whole tables, where a sparse tag would have
// every query test each row.
export const IsExcluded: TagTrait = trait().setStorage('table');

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
  type: 'add' | 'change',
  id: number,
  tracksPairs: boolean
): TrackingGroup {
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (
      group.type === type &&
      group.id === id &&
      group.logic === logic &&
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
    from: 0,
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
      group ??= ensureTrackingGroup(groups, logic, trackingType, id, false);
      query.traitInstances.push(instance);

      const genId = instance.generationId;
      group.bitmasks[genId] = (group.bitmasks[genId] || 0) | instance.bitflag;

      // A Removed tracks the loss tag. The query also reads the trait itself, whose loss leaves
      // the tag and whose return ends the match. The reader sets the count it reads from.
      const lost = trait[$internal].lossOf;
      if (lost === undefined) continue;
      const source = ensureTraitInstance(ctx, lost);
      source.loss = instance;
      instance.lossOf = source;
      query.traitInstances.push(source);
      group.from = Infinity;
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
    orGroups: [],
    keepStaticMatches: false,
    reconcileWrite: null,
  });
}

/** Bind a predicate to this world's trait store. */
function bindValueFilter(ctx: WorldContext, modifier: WhereModifier): ValueFilter {
  const [trait, predicate] = modifier.inputs;
  const instance = ensureTraitInstance(ctx, trait);
  const read = bindValueReader(ctx, instance);
  return { instance, test: (eid) => predicate(read(eid)) };
}

/** Reuse one complete record when reading a column-backed trait for a predicate. */
function bindValueReader(ctx: WorldContext, instance: TraitInstance) {
  const traitCtx = instance.context;
  if (traitCtx.type !== 'soa') return (eid: number) => traitCtx.get(ctx, eid, instance.store);
  let record: ReturnType<typeof traitCtx.get>;
  return (eid: number) => {
    if (record === undefined) record = traitCtx.get(ctx, eid, instance.store);
    else traitCtx.getInto(ctx, eid, instance.store, record);
    return record;
  };
}

function hasStaticBranch(group: OrGroup) {
  return (
    group.masks.length !== 0 ||
    group.pairs.length !== 0 ||
    group.values.length !== 0 ||
    group.not.length !== 0
  );
}

/** Compile one disjunction and report whether it can match a traitless entity. */
function addOrGroup(ctx: WorldContext, query: QueryInstance, modifier: Modifier): boolean {
  const group: OrGroup = { masks: [], pairs: [], values: [], not: [], tracking: [] };
  for (const trait of modifier.traits) {
    const instance = ensureTraitInstance(ctx, trait);
    query.traitInstances.push(instance);
    addMaskBits(group.masks, instance.generationId, instance.bitflag, 3);
  }
  if (modifier.pairs !== null) {
    for (const pair of modifier.pairs) group.pairs.push(addPairFilter(ctx, query, pair, 3));
  }

  let hasNegation = false;
  if (modifier.modifiers !== null) {
    for (const branch of modifier.modifiers) {
      if (isWhereModifier(branch)) {
        const value = bindValueFilter(ctx, branch);
        query.traitInstances.push(value.instance);
        group.values.push(value);
      } else if (branch.type === 'not') {
        hasNegation = true;
        // A single absent trait shares the mask check with the positive alternatives.
        if (branch.traits.length === 1 && branch.pairs === null) {
          const instance = ensureTraitInstance(ctx, branch.traits[0]);
          query.traitInstances.push(instance);
          addMaskBits(group.masks, instance.generationId, instance.bitflag, 2);
          continue;
        }
        const masks: number[] = [];
        const pairs: ResolvedRelationFilter[] = [];
        for (const trait of branch.traits) {
          const instance = ensureTraitInstance(ctx, trait);
          query.traitInstances.push(instance);
          addMaskBits(masks, instance.generationId, instance.bitflag, 2);
        }
        if (branch.pairs !== null) {
          for (const pair of branch.pairs) pairs.push(addPairFilter(ctx, query, pair, 5));
        }
        group.not.push({ masks, pairs });
      } else if (isTrackingModifier(branch)) {
        const trackers: TrackingGroup[] = [];
        addTrackingModifier(ctx, query, branch, 'or', trackers);
        group.tracking.push(trackers);
        query.trackingGroups.push(...trackers);
      }
    }
  }

  if (!group.tracking.length && !hasStaticBranch(group)) return true;
  ensureQueryFilters(query).orGroups.push(group);
  return hasNegation;
}

/** Compile masks and filters and report whether spawn and destroy must visit this query. */
export function compileQueryTerms(ctx: WorldContext, query: QueryInstance): boolean {
  const parameters = query.parameters;
  // Static masks are assembled after registering the modifier dependencies.
  const required: TraitInstance[] = [];
  const forbidden: TraitInstance[] = [];
  const or: TraitInstance[] = [];
  let matchesTraitless = true;
  const all = query.traitInstances;
  const masks = query.masks;

  for (let i = 0; i < parameters.length; i++) {
    let parameter = parameters[i];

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
      // A lone negated branch uses the ordinary exclusion masks and pair filters.
      if (
        parameter.type === 'or' &&
        parameter.traits.length === 0 &&
        parameter.pairs === null &&
        parameter.modifiers?.length === 1 &&
        parameter.modifiers[0].type === 'not'
      )
        parameter = parameter.modifiers[0];

      const traits = parameter.traits;
      const pairs = parameter.pairs;
      if (isWhereModifier(parameter)) {
        const value = bindValueFilter(ctx, parameter);
        (ensureQueryFilters(query).requiredValues ??= []).push(value);
        required.push(value.instance);
      } else if (parameter.type === 'not') {
        for (let j = 0; j < traits.length; j++) forbidden.push(ensureTraitInstance(ctx, traits[j]));
        if (pairs !== null)
          for (let j = 0; j < pairs.length; j++) addPairFilter(ctx, query, pairs[j], 2);
      } else if (parameter.type === 'or') {
        // The static mask table has room for one trait-only Or, across all generations.
        if (or.length === 0 && pairs === null && parameter.modifiers === null) {
          for (const trait of traits) or.push(ensureTraitInstance(ctx, trait));
        } else if (!addOrGroup(ctx, query, parameter)) matchesTraitless = false;
      } else if (isTrackingModifier(parameter)) {
        addTrackingModifier(ctx, query, parameter, 'and', query.trackingGroups);
      } else if (parameter.type === 'read') {
        // A read trait is required like the bare trait.
        for (let j = 0; j < traits.length; j++) {
          required.push(ensureTraitInstance(ctx, traits[j]));
        }
      } else {
        for (let j = 0; j < traits.length; j++) ensureTraitInstance(ctx, traits[j]);
      }
    } else {
      const t = parameter as Trait;
      if (assertsEnabled) assertRelationCalled(t);
      required.push(ensureTraitInstance(ctx, t));
    }
  }

  const excluded = ensureTraitInstance(ctx, IsExcluded);
  forbidden.push(excluded);
  // A query of the world alone also requires what every query forbids, so no entity matches it.
  if (query.ofWorld) required.push(excluded);

  if (query.isTracking && query.filters !== null) {
    query.filters.keepStaticMatches =
      query.trackingGroups.every((group) => group.logic === 'or') &&
      query.filters.orGroups.every(hasStaticBranch);
  }

  for (let i = 0; i < required.length; i++) {
    all.push(required[i]);
    addMaskBits(masks, required[i].generationId, required[i].bitflag, 1);
  }
  for (let i = 0; i < forbidden.length; i++) {
    all.push(forbidden[i]);
    addMaskBits(masks, forbidden[i].generationId, forbidden[i].bitflag, 2);
  }
  for (let i = 0; i < or.length; i++) {
    all.push(or[i]);
    addMaskBits(masks, or[i].generationId, or[i].bitflag, 3);
  }

  // A query that is one value test over one mask word rechecks a written entity with those alone.
  const values = query.filters?.requiredValues;
  if (
    values?.length === 1 &&
    masks.length === 4 &&
    parameters.every(
      (p) => typeof p === 'function' || (isModifier(p) && (p.type === 'where' || p.type === 'read'))
    )
  ) {
    const [generation, required, forbidden] = masks;
    const entityMasks = ctx.entityMasks;
    const archetypes = ctx.archetypes;
    const test = values[0].test;
    query.filters!.reconcileWrite = (entity) => {
      const eid = getEntityId(entity);
      const words = getMatchWords(archetypes, eid);
      const held = readHeld(entityMasks, words, generation, eid >>> 10, (eid & 1023) << 2);
      if (matchesMaskWord(held, required, forbidden, 0) && test(eid)) {
        addEntityToQuery(query, entity);
      } else removeEntityFromQuery(query, entity);
    };
  }

  // Spawn and destroy tell a query that an entity without traits can satisfy. Of the tracking
  // queries only one with tracked alternatives in an Or can be satisfied that way. Any other
  // tracking term needs the entity to hold what it names, which its stamps say.
  if (query.identifierFilters !== undefined) return false;
  if (query.isTracking) return query.filters !== null && query.filters.keepStaticMatches;
  return matchesTraitless && !hasPositiveMask(masks);
}

/** A required or or bit means a matching slot holds a live entity, since destroy clears every bit. */
export function hasPositiveMask(masks: number[]) {
  for (let i = 0; i < masks.length; i += 4) if (masks[i + 1] !== 0 || masks[i + 3] !== 0) return true;
  return false;
}
