import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { IdentifierKey } from '../identifier/types';
import { $internal } from '../internal';
import { getRelationSources } from '../relation/targets';
import { REMOVED_WORD } from '../trait/mask-table';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { batchQueryUpdates, queueQueryRecheck, recheckQuery } from './updates';
import {
  matchesQuery,
  matchesQueryWithFilters,
  matchesMaskWord,
  matchesQueryFilters,
} from './matching';
import { addEntityToQuery, removeEntityFromQuery } from './membership';
import { bindValueReader } from './terms';
import {
  notifyChangedTrackingQueries,
  checkQueryTracking,
  recordQueryTrackingFilter,
  recordQueryTrackingPair,
  clearPendingChanges,
  resetQueryTrackingBitmasks,
} from './tracking';
import type {
  EventType,
  QueryInstance,
  ResolvedRelationFilter,
  Transition,
  TransitionCache,
  WhereModifier,
} from './types';

// A null entry marks a query list that cannot be matched from one word.
const transitions = new WeakMap<QueryInstance[], TransitionCache | null>();

export function invalidateQueryTransitions(queries: QueryInstance[]) {
  transitions.delete(queries);
}

function createTransitionCache(queries: QueryInstance[]): TransitionCache | null {
  const generation = queries[0].masks[0];
  let mask = 0;
  for (const query of queries) {
    const masks = query.masks;
    if (
      query.filters !== null ||
      query.identifierFilters !== undefined ||
      masks.length !== 4 ||
      masks[0] !== generation
    )
      return null;
    mask |= masks[1] | masks[2] | masks[3];
  }
  return { generation, mask, byWord: new Map() };
}

function reconcileCachedQueries(ctx: WorldContext, entity: Entity, queries: QueryInstance[]) {
  let cache = transitions.get(queries);
  if (cache === undefined) {
    cache = createTransitionCache(queries);
    transitions.set(queries, cache);
  }
  return cache === null ? 0 : reconcileByTransition(ctx, entity, queries, cache);
}

/** A query can only contain an entity that has held its positive terms. */
function compileTransition(queries: QueryInstance[], held: number, everHeld: number): Transition {
  const actions: number[] = [];
  for (let i = 0; i < queries.length; i++) {
    const masks = queries[i].masks;
    const required = masks[1];
    const forbidden = masks[2];
    const or = masks[3];
    if (matchesMaskWord(everHeld, required, 0, or)) {
      actions.push(matchesMaskWord(held, required, forbidden, or) ? i : ~i);
    }
  }
  return { everHeld, actions };
}

/** Returns the length of the prefix handled from the trait word, or zero for direct matching. */
function reconcileByTransition(
  ctx: WorldContext,
  entity: Entity,
  queries: QueryInstance[],
  cache: TransitionCache
) {
  const eid = getEntityId(entity);
  const page = ctx.entityMasks[cache.generation][eid >>> 10];
  const slot = (eid & 1023) << 2;
  const held = page[slot] & cache.mask;
  const everHeld = (held | page[slot + REMOVED_WORD]) & cache.mask;
  const byWord = cache.byWord;
  if (byWord === null) return reconcileMaskWord(queries, entity, held, everHeld);
  let transition = byWord.get(held);
  if (transition === undefined || (everHeld & ~transition.everHeld) !== 0) {
    if (transition === undefined && byWord.size === 128) {
      // Stop compiling when the list sees too many distinct combinations.
      cache.byWord = null;
      return 0;
    }
    // Widen the possible removals across entities that share their current traits.
    transition = compileTransition(queries, held, everHeld | (transition?.everHeld ?? 0));
    byWord.set(held, transition);
  }
  const count = queries.length;
  const actions = transition.actions;
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (action >= 0) addEntityToQuery(queries[action], entity);
    else removeEntityFromQuery(queries[~action], entity);
  }
  return count;
}

/** Every query in the prefix reads the same trait word. Subscribers can append other queries. */
function reconcileMaskWord(queries: QueryInstance[], entity: Entity, held: number, everHeld: number) {
  const count = queries.length;
  for (let i = 0; i < count; i++) {
    const query = queries[i];
    const masks = query.masks;
    const required = masks[1];
    const or = masks[3];
    if (!matchesMaskWord(everHeld, required, 0, or)) continue;
    if (matchesMaskWord(held, required, masks[2], or)) addEntityToQuery(query, entity);
    else removeEntityFromQuery(query, entity);
  }
  return count;
}

function reconcileQueries(ctx: WorldContext, entity: Entity, queries: QueryInstance[]) {
  // A query a subscriber registers during the walk is filled as it is made, so the walk covers only
  // the queries the list held when the event arrived.
  const count = queries.length;
  const start = count < 4 ? 0 : reconcileCachedQueries(ctx, entity, queries);
  for (let i = start; i < count; i++) {
    const query = queries[i];
    // A subscriber can also drop a query, which shortens the list.
    if (query === undefined) return;
    reconcileStaticQuery(ctx, entity, query);
  }
}

function reconcileStaticQuery(ctx: WorldContext, entity: Entity, query: QueryInstance) {
  if (query.inputs && ctx.queryRoot !== undefined) {
    queueQueryRecheck(ctx, query.inputs, entity);
  } else if (
    matchesQuery(ctx, query, entity) &&
    (query.filters === null || matchesQueryFilters(ctx, query, entity))
  ) {
    addEntityToQuery(query, entity);
  } else removeEntityFromQuery(query, entity);
}

export function enterTraitlessQueries(ctx: WorldContext, entity: Entity) {
  // Queries that can match without traits need an initial membership check.
  const notQueries = ctx.notQueries;
  for (let i = 0; i < notQueries.length; i++) {
    const query = notQueries[i];
    resetQueryTrackingBitmasks(query, getEntityId(entity));
    if (query.filters?.tracking) {
      if (checkQueryTracking(ctx, query, entity, 'change', -1, 0)) addEntityToQuery(query, entity);
    } else if (!query.isTracking) {
      const matches =
        query.filters !== null
          ? matchesQueryWithFilters(ctx, query, entity)
          : matchesQuery(ctx, query, entity);
      if (matches) addEntityToQuery(query, entity);
    }
  }
}

/** Reconcile the static queries that filter by a key after an assignment changes. */
export function reconcileKeyQueries(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  key: IdentifierKey
) {
  const queries = data.identifier!.queries.get(key);
  if (queries !== undefined) reconcileQueries(ctx, entity, queries);
}

/** Replacement changes key-filtered tracking queries while presence stays the same. */
export function refreshTrackingQueries(ctx: WorldContext, entity: Entity, data: TraitInstance) {
  for (const query of data.trackingQueries) {
    if (query.identifierFilters === undefined) continue;
    // Replacement is not a tracked event, so the recheck reads history and records nothing.
    if (query.inputs) queueQueryRecheck(ctx, query.inputs, entity);
    else recheckQuery(query, entity, false);
  }
}

function reconcileChangedTracking(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  target?: Entity
) {
  notifyChangedTrackingQueries(ctx, entity, data);
  if (target !== undefined) reconcileRelationQueries(ctx, data, entity, target, 'change', true);
}

/** Select the write handler when queries join or leave the trait, outside the write path. */
export function refreshWriteHandler(data: TraitInstance) {
  const queries = data.valueQueries;
  if (queries === null) {
    if (data.trackingQueries.length === 0) {
      data.reconcileWrite = undefined;
    } else if (data.trackingQueries.length === 1 && !data.trait[$internal].relation) {
      data.reconcileWrite = reconcileChangedTracking;
    } else {
      data.reconcileWrite = (ctx, entity, instance, target) => {
        if (instance.subscribedQueryCount)
          batchQueryUpdates(ctx, entity, reconcileChangedTracking, instance, target);
        else reconcileChangedTracking(ctx, entity, instance, target);
      };
    }
  } else if (data.trackingQueries.length === 0 && queries.length === 1) {
    data.reconcileWrite = queries[0].filters!.reconcileWrite ?? updateValueQueries;
  } else if (
    queries.length > 1 &&
    queries.every((q) => q.parameters.length === 1 && q.filters!.reconcileWrite !== null)
  ) {
    // Standalone predicates on the same trait share their mask and one borrowed value.
    const [generation, required, forbidden] = queries[0].masks;
    const pages = queries[0].ctx.entityMasks[generation];
    const read = bindValueReader(queries[0].ctx, data);
    const predicates = queries.map((q) => (q.parameters[0] as WhereModifier).inputs[1]);
    const update = (_ctx: WorldContext, entity: Entity) => {
      const eid = getEntityId(entity);
      const held = matchesMaskWord(pages[eid >>> 10][(eid & 1023) << 2], required, forbidden, 0);
      const value = held ? read(eid) : undefined;
      for (let i = 0; i < queries.length; i++) {
        if (held && predicates[i](value)) addEntityToQuery(queries[i], entity);
        else removeEntityFromQuery(queries[i], entity);
      }
    };
    data.reconcileWrite = bindValueQueries(update);
  } else data.reconcileWrite = bindValueQueries(updateValueQueries);
}

function bindValueQueries(
  update: typeof updateValueQueries
): NonNullable<TraitInstance['reconcileWrite']> {
  const reconcile = (ctx: WorldContext, entity: Entity, data: TraitInstance, target?: Entity) => {
    if (data.trackingQueries.length !== 0) reconcileChangedTracking(ctx, entity, data, target);
    update(ctx, entity, data);
  };
  return (ctx, entity, data, target) => batchQueryUpdates(ctx, entity, reconcile, data, target);
}

function updateValueQueries(ctx: WorldContext, entity: Entity, data: TraitInstance) {
  const queries = data.valueQueries!;
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    const reconcile = query.filters!.reconcileWrite;
    if (reconcile !== null) {
      reconcile(ctx, entity);
      continue;
    }
    // Changed on this trait already evaluated the whole query for this write.
    if (query.isTracking && (query.changedMasks[data.generationId] & data.bitflag) !== 0) continue;
    if (query.inputs) {
      queueQueryRecheck(ctx, query.inputs, entity);
      continue;
    }
    const matches = query.isTracking
      ? checkQueryTracking(ctx, query, entity, 'change', -1, 0)
      : matchesQueryWithFilters(ctx, query, entity);
    if (query.entities.has(entity) === matches) continue;
    if (matches) addEntityToQuery(query, entity);
    else removeEntityFromQuery(query, entity);
  }
}

/** Record both events before matching a tracking query against the final membership. */
export function reconcileMachine(
  ctx: WorldContext,
  entity: Entity,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  marker: TraitInstance | undefined,
  dying: boolean
) {
  if (ctx.defersChanges) clearPendingChanges(ctx, getEntityId(entity));
  // Self-entry can replace the state value while preserving its trait bit.
  if (before === after && before?.trackingQueries.length === 0 && before.valueQueries === null)
    return;
  if (
    before !== after &&
    !before?.reconcileMembership &&
    !after?.reconcileMembership &&
    !marker?.reconcileMembership
  )
    return;
  batchQueryUpdates(ctx, entity, reconcileMachineQueries, before, after, marker, dying);
}

function reconcileMachineQueries(
  ctx: WorldContext,
  entity: Entity,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  marker: TraitInstance | undefined,
  dying: boolean
) {
  let queries: Set<QueryInstance> | undefined;
  let tracked: Set<QueryInstance> | undefined;
  let anchored = false;
  if (before === after && before?.valueQueries) {
    for (const query of before.valueQueries) {
      if (!query.isTracking) (queries ??= new Set()).add(query);
    }
  }
  for (let i = 0; i < 3; i++) {
    const instance = i === 0 ? before : i === 1 ? after : marker;
    if (instance === undefined) continue;
    if (before !== after) {
      for (const query of instance.queries) (queries ??= new Set()).add(query);
      anchored ||= instance.anchorRelations.length !== 0;
    }
    for (const query of instance.trackingQueries) (tracked ??= new Set()).add(query);
  }
  if (queries)
    for (const query of queries) {
      if (dying) removeEntityFromQuery(query, entity);
      else reconcileStaticQuery(ctx, entity, query);
    }
  if (tracked)
    for (const query of tracked) {
      let matches = false;
      for (let i = 0; i < 3; i++) {
        const instance = i === 0 ? before : i === 1 ? after : marker;
        if (instance === undefined) continue;
        matches = checkQueryTracking(
          ctx,
          query,
          entity,
          i === 0 || after === undefined ? 'remove' : 'add',
          instance.generationId,
          instance.bitflag
        );
      }
      if (query.inputs) {
        queueQueryRecheck(ctx, query.inputs, entity, true);
      } else if (matches) addEntityToQuery(query, entity);
      else removeEntityFromQuery(query, entity);
    }
  if (anchored)
    for (let i = 0; i < 3; i++) {
      const instance = i === 0 ? before : i === 1 ? after : marker;
      if (instance !== undefined && instance.anchorRelations.length !== 0)
        reconcileAnchoredQueries(ctx, entity, instance, dying);
    }
}

/** Trait removal does not reach the static queries a destroyed entity satisfied without a trait. */
export function exitTraitlessQueries(ctx: WorldContext, entity: Entity) {
  const queries = ctx.notQueries;
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    if (!query.isTracking) removeEntityFromQuery(query, entity);
    else if (query.filters?.tracking && !checkQueryTracking(ctx, query, entity, 'change', -1, 0)) {
      removeEntityFromQuery(query, entity);
    }
  }
}

/**
 * Re-evaluate the anchored queries that read a trait after an event on an entity. The entity can
 * only be in the ones anchored to a target it holds, and a dying entity only leaves them.
 */
function reconcileAnchoredQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  dying: boolean
) {
  const relations = instance.anchorRelations;
  const eid = getEntityId(entity);
  for (let r = 0; r < relations.length; r++) {
    const targets = relations[r].relationTargets?.[eid >>> 10]?.[eid & 1023];
    if (targets === undefined) continue;
    if (typeof targets === 'number') reconcileTargetQueries(ctx, entity, targets as Entity, dying);
    else {
      for (let i = 0; i < targets.length; i++) reconcileTargetQueries(ctx, entity, targets[i], dying);
    }
  }
}

/** Re-evaluate an entity against the anchored queries that name a target. */
function reconcileTargetQueries(ctx: WorldContext, entity: Entity, target: Entity, dying: boolean) {
  const targetId = getEntityId(target);
  const queries = ctx.targetQueries[targetId >>> 10]?.[targetId & 1023];
  if (queries === undefined) return;
  for (let i = queries.length - 1; i >= 0; i--) {
    const query = queries[i];
    if (!query.anchored) continue;
    if (dying) removeEntityFromQuery(query, entity);
    else reconcileStaticQuery(ctx, entity, query);
  }
}

/**
 * Re-evaluate the queries that filter on or track the pairs of a relation after a pair event. A
 * pair write or a dying entity leaves static membership alone and only concerns tracking queries.
 */
export /* @inline */ function reconcileRelationQueries(
  ctx: WorldContext,
  instance: TraitInstance,
  entity: Entity,
  target: Entity,
  eventType: EventType,
  trackingOnly: boolean
): void {
  // Most relations have no such query, so the check stays with the caller and the work is a call.
  if (
    instance.relationQueries.length !== 0 ||
    instance.anchorRelations.length !== 0 ||
    instance.relationQueryIdentifiers !== undefined
  ) {
    reconcilePairQueries(ctx, instance, entity, target, eventType, trackingOnly);
  }
}

/** Exported so the inline guard in reconcileRelationQueries can expand in other modules. */
export function reconcilePairQueries(
  ctx: WorldContext,
  instance: TraitInstance,
  entity: Entity,
  target: Entity,
  eventType: EventType,
  trackingOnly: boolean
): void {
  if (!trackingOnly && instance.anchorRelations.length !== 0) {
    // The entity no longer lists a target it lost, so the queries of that target are named here.
    if (eventType === 'remove') reconcileTargetQueries(ctx, entity, target, false);
    reconcileAnchoredQueries(ctx, entity, instance, false);
  }
  const queries = instance.relationQueries;
  const traitId = instance.trait.id;
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    if (!hasPairFilter(query, traitId, target)) continue;
    if (query.isTracking) {
      recordQueryTrackingPair(query, entity, traitId, target, eventType);
    } else if (trackingOnly) continue;
    queueQueryRecheck(ctx, query.inputs!, entity, query.isTracking);
  }
  if (!trackingOnly && instance.relationQueryIdentifiers !== undefined) {
    reconcileIdentifiedRelationQueries(ctx, instance, entity);
  }
}

/**
 * A pair event can change a query only through a filter on that relation that names the target.
 * A filter with a target query is counted for any target, since the target may be leaving it.
 */
function hasPairFilter(query: QueryInstance, traitId: number, target: Entity): boolean {
  const pairs = query.filters!.pairs;
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    if (pair.target !== target && pair.targetQueryMatches === undefined) continue;
    if (pair.relation[$internal].trait.id === traitId) return true;
  }
  return false;
}

/** A required local key rules out relation queries for every other name. */
function reconcileIdentifiedRelationQueries(
  ctx: WorldContext,
  instance: TraitInstance,
  entity: Entity
) {
  const eid = getEntityId(entity);
  for (const identifier of instance.relationQueryIdentifiers!) {
    const index = ctx.traitInstances[identifier.id]?.identifier;
    const key = index?.targets[eid >>> 10]?.[eid & 1023];
    if (key === undefined) continue;
    const queries = index!.queries.get(key);
    if (queries === undefined) continue;
    for (const query of queries) {
      const first = query.identifierFilters![0];
      if (first.identifier !== identifier || first.target !== key) continue;
      const pairs = query.filters?.pairs;
      if (pairs === undefined) continue;
      let required = false;
      for (let i = 0; i < pairs.length; i++) {
        if (pairs[i].term === 1 && pairs[i].relation[$internal].trait === instance.trait) {
          required = true;
          break;
        }
      }
      if (required) queueQueryRecheck(ctx, query.inputs!, entity);
    }
  }
}

/**
 * A dying entity only leaves static queries, since losing a forbidden trait must not let it enter
 * one. Tracking queries get the removal, and every pair the entity kept counts as removed.
 */
export function reconcileDyingTraitQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  targets: readonly Entity[] | undefined
) {
  // An anchored query of a target the entity holds need not read this trait, so the world's
  // count decides here. Each anchored relation can reach several queries through its targets.
  if (
    ctx.subscribedQueryCount &&
    (instance.queries.length + instance.trackingQueries.length > 1 ||
      instance.anchorRelations.length !== 0 ||
      (targets !== undefined && instance.relationQueries.length !== 0))
  ) {
    batchQueryUpdates(ctx, entity, exitDyingQueries, instance, targets);
  } else exitDyingQueries(ctx, entity, instance, targets);
}

function exitDyingQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  targets: readonly Entity[] | undefined
) {
  exitStaticQueries(ctx, entity, instance.queries);
  if (targets !== undefined) exitStaticQueries(ctx, entity, instance.relationQueries);
  if (instance.anchorRelations.length !== 0) reconcileAnchoredQueries(ctx, entity, instance, true);
  if (instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, 'remove');
  }
  if (targets !== undefined && instance.relationQueries.length !== 0) {
    for (const t of targets) reconcileRelationQueries(ctx, instance, entity, t, 'remove', true);
  }
}

function exitStaticQueries(ctx: WorldContext, entity: Entity, queries: QueryInstance[]) {
  for (let i = 0; i < queries.length; i++) {
    if (!queries[i].isTracking) removeEntityFromQuery(queries[i], entity);
  }
}

/** Bind structural query work when its inputs change. Unqueried traits only update their bit. */
export function refreshMembershipHandler(ctx: WorldContext, instance: TraitInstance) {
  const { queries, trackingQueries, anchorRelations, subscribedQueryCount } = instance;
  const count = queries.length + trackingQueries.length;
  if (subscribedQueryCount && (anchorRelations.length || count > 1)) {
    // Independent siblings can finish before the only query that can publish or propagate.
    if (
      subscribedQueryCount === 1 &&
      !anchorRelations.length &&
      !trackingQueries.length &&
      queries.every((query) => query.filters === null)
    ) {
      const subscribed = queries.find(hasQuerySubscriptions);
      if (subscribed) {
        const ordered = queries.filter((query) => query !== subscribed);
        ordered.push(subscribed);
        instance.reconcileMembership = (_, entity) => reconcileQueries(ctx, entity, ordered);
        return;
      }
    }
    instance.reconcileMembership = batchTraitQueries;
  } else if (!anchorRelations.length && count === 1 && queries.length === 1) {
    instance.reconcileMembership = reconcileSingleQuery;
  } else {
    instance.reconcileMembership =
      count || anchorRelations.length ? reconcileTraitQueryLists : undefined;
  }
}

function reconcileSingleQuery(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  reconcileStaticQuery(ctx, entity, instance.queries[0]);
}

/** Dependent queries hold a subscription set too. */
export function hasQuerySubscriptions(query: QueryInstance) {
  return query.addSubscriptions !== null || query.removeSubscriptions !== null;
}

function batchTraitQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  batchQueryUpdates(ctx, entity, reconcileTraitQueryLists, instance, eventType);
}

function reconcileTraitQueryLists(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  if (instance.queries.length !== 0) reconcileQueries(ctx, entity, instance.queries);
  if (instance.anchorRelations.length !== 0) reconcileAnchoredQueries(ctx, entity, instance, false);
  if (instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, eventType);
  }
}

export function reconcileTrackingQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  // The entity may now pass a static term that deferred its writes.
  if (ctx.defersChanges) clearPendingChanges(ctx, getEntityId(entity));
  if (instance.relationTargets !== undefined) {
    reconcileRelationTracking(ctx, entity, instance, eventType);
    return;
  }
  const trackingQueries = instance.trackingQueries;
  for (let i = 0; i < trackingQueries.length; i++) {
    settleTrackingQuery(ctx, trackingQueries[i], entity, instance, eventType);
  }
}

/** A query that reads a relation only through pairs hears of it from the pair events. */
function reconcileRelationTracking(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  const { trackingQueries, generationId, bitflag } = instance;
  for (let i = 0; i < trackingQueries.length; i++) {
    const query = trackingQueries[i];
    if (!readsPairsOnly(query, generationId, bitflag)) {
      settleTrackingQuery(ctx, query, entity, instance, eventType);
    }
  }
}

function settleTrackingQuery(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  const { generationId, bitflag } = instance;
  const match = checkQueryTracking(ctx, query, entity, eventType, generationId, bitflag);
  if (query.inputs && ctx.queryRoot !== undefined) {
    queueQueryRecheck(ctx, query.inputs, entity, tracksTrait(query, generationId, bitflag));
  } else if (!match) removeEntityFromQuery(query, entity);
  // An event on a static term lets the entity in but does not repeat an entry it already has.
  else if (!query.entities.has(entity) || tracksTrait(query, generationId, bitflag)) {
    addEntityToQuery(query, entity);
  }
}

/** The trait is in none of the query's masks and none of its tracked trait terms. */
function readsPairsOnly(query: QueryInstance, generationId: number, bitflag: number) {
  if (tracksTrait(query, generationId, bitflag) || hasMaskBit(query.masks, generationId, bitflag)) {
    return false;
  }
  const filters = query.filters;
  if (filters === null) return true;
  if (filters.requiredValues !== null || filters.orValues !== null) return false;
  if (filters.orMasks !== null && hasMaskBit(filters.orMasks, generationId, bitflag)) return false;
  for (let i = 0; i < filters.not.length; i++) {
    if (hasMaskBit(filters.not[i].masks, generationId, bitflag)) return false;
  }
  return true;
}

function hasMaskBit(masks: number[], generationId: number, bitflag: number) {
  for (let i = 0; i < masks.length; i += 4) {
    if (masks[i] === generationId && ((masks[i + 1] | masks[i + 2] | masks[i + 3]) & bitflag) !== 0) {
      return true;
    }
  }
  return false;
}

function tracksTrait(query: QueryInstance, generationId: number, bitflag: number) {
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].pairs === null && (groups[i].bitmasks[generationId]! & bitflag) !== 0) return true;
  }
  return false;
}

// Counts the multi-trait adds settled. Each marks the queries it has matched with its own number.
let settles = 0;

/**
 * Settle the queries of the traits an entity gained in one add. Membership is final, so a query
 * that reads several of the traits is matched once and entered once.
 */
export function reconcileGainedTraits(
  ctx: WorldContext,
  entity: Entity,
  gained: TraitInstance[],
  start: number,
  end: number
) {
  const settle = ++settles;
  for (let i = start; i < end; i++) {
    const instance = gained[i];
    const queries = instance.queries;
    for (let j = 0; j < queries.length; j++) {
      const query = queries[j];
      if (query.settled === settle) continue;
      query.settled = settle;
      reconcileStaticQuery(ctx, entity, query);
    }
    if (instance.anchorRelations.length !== 0) reconcileAnchoredQueries(ctx, entity, instance, false);
    if (instance.trackingQueries.length !== 0) {
      reconcileTrackingQueries(ctx, entity, instance, 'add');
    }
  }
}

/** Record the changed pair for its sources before their query checks membership. */
export function bindTargetFilter(
  ctx: WorldContext,
  query: QueryInstance,
  pair: ResolvedRelationFilter,
  eventType: 'add' | 'remove'
) {
  const inputs = query.inputs!;
  const tracked = pair.term === 4;
  const apply = (_ctx: WorldContext, _root: null, sources: readonly Entity[]) => {
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (tracked) recordQueryTrackingFilter(query, source, pair, eventType);
      queueQueryRecheck(ctx, inputs, source, tracked);
    }
  };
  return (target: Entity) => {
    const sources = getRelationSources(ctx, pair.relation, target);
    if (sources.length > 1 && hasQuerySubscriptions(query)) {
      batchQueryUpdates(ctx, null, apply, sources);
    } else apply(ctx, null, sources);
  };
}
