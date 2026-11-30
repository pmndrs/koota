import { getMatchWords } from '../archetype/rows';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { IdentifierKey, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { getRelationSources } from '../relation/targets';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { matchesArchetype } from './archetypes';
import { flushQueryBatch, notifyQuerySubscribers } from './hooks';
import {
  matchesBefore,
  matchesMaskWord,
  matchesQuery,
  matchesQueryFilters,
  matchesQueryMasks,
  matchesQueryWithFilters,
  readHeld,
} from './matching';
import { addEntityToQuery, removeEntityFromQuery } from './membership';
import { bindValueReader } from './terms';
import {
  markTraitChanged,
  notifyChangedTrackingQueries,
  checkQueryTracking,
  recordQueryTrackingFilter,
  recordQueryTrackingPair,
  clearPendingChanges,
  resetQueryTrackingBitmasks,
} from './tracking';
import type { EventType, QueryInstance, ResolvedRelationFilter } from './types';

/**
 * A watched query that keeps no list has nothing to say which entities it held. Each change
 * that reaches it compares what the entity held before with what it holds now, and tells the
 * subscribers when the answer differs.
 */
function reconcileUnlisted(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  flips: number[] | null,
  generation: number,
  bit: number
) {
  if (ctx.destroying === entity) {
    releaseDyingMatch(ctx, query, entity, false);
    return;
  }
  const eid = getEntityId(entity);
  const words = getMatchWords(ctx.archetypes, eid);
  const masks = query.masks;
  const entityMasks = ctx.entityMasks;
  const matches = matchesQueryMasks(masks, entityMasks, words, eid);
  if (matches !== matchesBefore(masks, entityMasks, words, eid, flips, generation, bit)) {
    notifyTransition(query, entity, matches);
  }
}

/**
 * A dying entity only leaves, and it leaves each query it was in when its destroy began once.
 * While it still holds its row it leaves a query when a trait it loses ends the match. Once it
 * is leaving it is in no query, and each is told at the first of its traits to go.
 */
function releaseDyingMatch(ctx: WorldContext, query: QueryInstance, entity: Entity, gone: boolean) {
  if (query.exitedAt === ctx.destroyId) return;
  if (
    matchesArchetype(query.masks, ctx.dyingHeld) &&
    !gone &&
    entity !== ctx.archetypes.leaving &&
    matchesQuery(ctx, query, entity)
  ) {
    return;
  }
  query.exitedAt = ctx.destroyId;
  if (matchesArchetype(query.masks, ctx.dyingHeld)) notifyTransition(query, entity, false);
}

function notifyTransition(query: QueryInstance, entity: Entity, entered: boolean) {
  query.version++;
  if (query.addSubscriptions !== null || query.removeSubscriptions !== null) {
    notifyQuerySubscribers(query, entity, entered);
  }
}

/**
 * Tells the watched queries without a list of a move that changed several traits at once. Each
 * is reached once, however many of its traits changed, and compares the entity before the whole
 * move with the entity after it.
 */
export function reconcileMovedQueries(
  ctx: WorldContext,
  entity: Entity,
  added: TraitInstance[],
  removed: TraitInstance[]
) {
  let flips: number[] | undefined;
  let id = 0;
  for (let n = 0; n < 2; n++) {
    const instances = n === 0 ? removed : added;
    for (let i = 0; i < instances.length; i++) {
      // A subscriber can add a query or drop one, so the list is read as it stands.
      const queries = instances[i].queries;
      for (let q = 0; q < queries.length; q++) {
        const query = queries[q];
        if (query.listed) continue;
        if (flips === undefined) {
          flips = clearFlips(ctx);
          for (let j = 0; j < removed.length; j++) {
            flips[removed[j].generationId] |= removed[j].bitflag;
          }
          for (let j = 0; j < added.length; j++) flips[added[j].generationId] |= added[j].bitflag;
          id = ++ctx.moveId;
        }
        if (query.seenAt === id) continue;
        query.seenAt = id;
        reconcileUnlisted(ctx, query, entity, flips, 0, 0);
      }
    }
  }
}

/** The world's list of flipped bits by mask generation, emptied for the next change to fill. */
function clearFlips(ctx: WorldContext): number[] {
  const flips = ctx.moveFlips;
  for (let g = 0; g < ctx.entityMasks.length; g++) flips[g] = 0;
  return flips;
}

/**
 * What a change of one trait does to the watched queries of its list, worked out once for each
 * word the entity can hold. It applies when every query of the list keeps no list and reads the
 * one mask word the trait is in. Such a query is decided by that word alone, before the change
 * and after it, so the word names the queries the entity enters and the ones it leaves.
 */
type WordTransitions = {
  /** The bits the queries of the list test. */
  mask: number;
  /** By held word, a query's index when the entity enters it and the complement when it leaves. */
  byWord: Map<number, number[]>;
};

// A null entry marks a list that one word does not decide.
const transitions = new WeakMap<QueryInstance[], WordTransitions | null>();

/** A list that gained or lost a query is worked out again. */
export function invalidateQueryTransitions(queries: QueryInstance[]) {
  transitions.delete(queries);
}

function createWordTransitions(queries: QueryInstance[], generation: number): WordTransitions | null {
  let mask = 0;
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    const masks = query.masks;
    if (query.listed || masks.length !== 4 || masks[0] !== generation) return null;
    mask |= masks[1] | masks[2] | masks[3];
  }
  return { mask, byWord: new Map() };
}

/** The queries a held word puts the entity in that the word before the change did not, and back. */
function compileWordTransition(queries: QueryInstance[], held: number, bit: number): number[] {
  const actions: number[] = [];
  for (let i = 0; i < queries.length; i++) {
    const masks = queries[i].masks;
    const matches = matchesMaskWord(held, masks[1], masks[2], masks[3]);
    if (matches !== matchesMaskWord(held ^ bit, masks[1], masks[2], masks[3])) {
      actions.push(matches ? i : ~i);
    }
  }
  return actions;
}

/** Tells the queries of a list of a change through its word. Returns false when it does not apply. */
function reconcileByWord(
  ctx: WorldContext,
  entity: Entity,
  queries: QueryInstance[],
  generation: number,
  bit: number
): boolean {
  let cache = transitions.get(queries);
  if (cache === undefined) {
    cache = createWordTransitions(queries, generation);
    transitions.set(queries, cache);
  }
  if (cache === null) return false;
  const eid = getEntityId(entity);
  const words = getMatchWords(ctx.archetypes, eid);
  const held =
    readHeld(ctx.entityMasks, words, generation, eid >>> 10, (eid & 1023) << 2) & cache.mask;
  let actions = cache.byWord.get(held);
  if (actions === undefined) {
    // Past this many words the entities hold too many combinations to keep one entry for
    // each. The word still decides every query, so it is tested against each in turn.
    if (cache.byWord.size === 128) {
      for (let i = 0; i < queries.length; i++) {
        const query = queries[i];
        const masks = query.masks;
        const matches = matchesMaskWord(held, masks[1], masks[2], masks[3]);
        if (matches !== matchesMaskWord(held ^ bit, masks[1], masks[2], masks[3])) {
          notifyTransition(query, entity, matches);
        }
      }
      return true;
    }
    actions = compileWordTransition(queries, held, bit);
    cache.byWord.set(held, actions);
  }
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    // A subscriber can drop a query, which shortens the list.
    const query = queries[action >= 0 ? action : ~action];
    if (query !== undefined) notifyTransition(query, entity, action >= 0);
  }
  return true;
}

/**
 * Re-evaluates the static queries of a list after an event. One that keeps a list is matched and
 * its list says whether the entity entered or left. One that keeps none compares before and
 * after, with the trait that changed named by its generation and bit. A list of several is
 * first tried through its word.
 */
function reconcileQueries(
  ctx: WorldContext,
  entity: Entity,
  queries: QueryInstance[],
  generation: number,
  bit: number
) {
  // A query a subscriber registers during the walk is filled as it is made, so the walk covers only
  // the queries the list held when the event arrived.
  const count = queries.length;
  if (
    count >= 3 &&
    bit !== 0 &&
    ctx.destroying !== entity &&
    reconcileByWord(ctx, entity, queries, generation, bit)
  ) {
    return;
  }
  for (let i = 0; i < count; i++) {
    const query = queries[i];
    // A subscriber can also drop a query, which shortens the list.
    if (query === undefined) return;
    if (!query.listed) {
      reconcileUnlisted(ctx, query, entity, null, generation, bit);
    } else if (
      matchesQuery(ctx, query, entity) &&
      (query.filters === null || matchesQueryFilters(ctx, query, entity))
    ) {
      addEntityToQuery(query, entity);
    } else removeEntityFromQuery(query, entity);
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
    if (query.filters?.keepStaticMatches) {
      if (checkQueryTracking(ctx, query, entity, 'change', -1, 0)) addEntityToQuery(query, entity);
    } else if (!query.listed) {
      // A new entity was in no query before.
      if (matchesQuery(ctx, query, entity)) notifyTransition(query, entity, true);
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
function reconcileKeyQueries(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  key: IdentifierKey
) {
  const queries = data.identifier!.queries.get(key);
  if (queries !== undefined) reconcileQueries(ctx, entity, queries, -1, 0);
}

/** Replacement changes key-filtered tracking queries while presence stays the same. */
function refreshTrackingQueries(ctx: WorldContext, entity: Entity, data: TraitInstance) {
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
  if (queries === undefined && tracked === undefined && !anchored) return;
  const outerBatch = ctx.queryBatch;
  ctx.queryBatch = [];
  try {
    if (queries) {
      // Both states and the marker flipped, which is the whole change for a query without a list.
      const flips = clearFlips(ctx);
      for (let i = 0; i < 3; i++) {
        const instance = i === 0 ? before : i === 1 ? after : marker;
        if (instance !== undefined) flips[instance.generationId] |= instance.bitflag;
      }
      for (const query of queries) {
        if (!query.listed) reconcileUnlisted(ctx, query, entity, flips, 0, 0);
        else if (
          !dying &&
          (query.filters === null
            ? matchesQuery(ctx, query, entity)
            : matchesQueryWithFilters(ctx, query, entity))
        )
          addEntityToQuery(query, entity);
        else removeEntityFromQuery(query, entity);
      }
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
        if (matches) addEntityToQuery(query, entity);
        else removeEntityFromQuery(query, entity);
      }
    if (anchored)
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
    if (!query.listed) releaseDyingMatch(ctx, query, entity, true);
    else if (!query.isTracking) removeEntityFromQuery(query, entity);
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
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    if (query.isTracking) {
      recordQueryTrackingPair(query, entity, instance.trait.id, target, eventType);
    } else if (trackingOnly) continue;
    queueQueryRecheck(ctx, query.inputs!, entity, query.isTracking);
  }
  if (!trackingOnly && instance.relationQueryIdentifiers !== undefined) {
    reconcileIdentifiedRelationQueries(ctx, instance, entity);
  }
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
    const query = queries[i];
    if (!query.listed) releaseDyingMatch(ctx, query, entity, false);
    else if (!query.isTracking) removeEntityFromQuery(query, entity);
  }
}

/** Re-evaluate the queries that include a trait after an entity gained or lost it alone. */
export function reconcileTraitQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  if (instance.queries.length !== 0) {
    reconcileQueries(ctx, entity, instance.queries, instance.generationId, instance.bitflag);
  }
  if (instance.anchorRelations.length !== 0) reconcileAnchoredQueries(ctx, entity, instance, false);
  if (instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, eventType);
  }
}

/**
 * The same for one trait of a move that changed several. The queries without a list have heard
 * of the whole move already, so only those that keep one are matched here.
 */
export function reconcileListedQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  const queries = instance.queries;
  const count = queries.length;
  for (let i = 0; i < count; i++) {
    const query = queries[i];
    if (query === undefined) break;
    if (!query.listed) continue;
    if (
      matchesQuery(ctx, query, entity) &&
      (query.filters === null || matchesQueryFilters(ctx, query, entity))
    ) {
      addEntityToQuery(query, entity);
    } else removeEntityFromQuery(query, entity);
  }
  if (instance.anchorRelations.length !== 0) reconcileAnchoredQueries(ctx, entity, instance, false);
  if (instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(
      ctx,
      entity,
      instance,
      eventType ?? readMembershipChange(entity, instance)
    );
  }
}

/** A batch lists a trait whose membership changed. The entity's final state says which way. */
function readMembershipChange(entity: Entity, instance: TraitInstance): 'add' | 'remove' {
  const eid = getEntityId(entity);
  return instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag ? 'add' : 'remove';
}

function reconcileTrackingQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: EventType
) {
  // The entity may now pass a static term that deferred its writes.
  if (ctx.defersChanges) clearPendingChanges(ctx, getEntityId(entity));
  const { trackingQueries, generationId, bitflag } = instance;
  for (let i = 0; i < trackingQueries.length; i++) {
    const query = trackingQueries[i];
    const match = checkQueryTracking(ctx, query, entity, eventType, generationId, bitflag);
    if (query.inputs && ctx.queryRoot !== undefined) {
      queueQueryRecheck(ctx, query.inputs, entity, tracksTrait(query, generationId, bitflag));
    } else if (!match) removeEntityFromQuery(query, entity);
    // An event on a static term lets the entity in but does not repeat an entry it already has.
    else if (!query.entities.has(entity) || tracksTrait(query, generationId, bitflag)) {
      addEntityToQuery(query, entity);
    }
  }
}

function tracksTrait(query: QueryInstance, generationId: number, bitflag: number) {
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].pairs === null && (groups[i].bitmasks[generationId]! & bitflag) !== 0) return true;
  }
  return false;
}

// Counts the batches reconciled. Each marks the queries it has matched with its own number.
let reconciles = 0;

/**
 * The reconcile phase of a batch, which brings every query up to date with what the batch wrote.
 * No write of a batch touches a query, so this is the one place its queries change. One update
 * scope covers the whole batch, so each query reports the entity at most once.
 */
export function reconcileBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number
) {
  if (ctx.subscribedQueryCount) {
    batchQueryUpdates(ctx, entity, reconcileBatchWrites, batch, traitStart, updateStart);
  } else reconcileBatchWrites(ctx, entity, batch, traitStart, updateStart);
}

/**
 * Membership is final here, so nothing can match a query that the whole batch does not. A query
 * that reads several of the traits gained or lost is matched once, so it is entered or left at
 * most once.
 */
function reconcileBatchWrites(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number
) {
  const updateEnd = batch.updateCount;
  if (updateEnd !== updateStart) runHeldUpdates(ctx, entity, batch.updates, updateStart, updateEnd);
  const traits = batch.traits;
  const traitEnd = batch.traitCount;
  // One trait has no query to share, so it reconciles as a single add or removal does.
  if (traitEnd - traitStart === 1) {
    const instance = traits[traitStart];
    const reconcile = instance.reconcileMembership!;
    reconcile(ctx, entity, instance, undefined);
    return;
  }
  if (traitEnd === traitStart) return;
  const pass = ++reconciles;
  for (let i = traitStart; i < traitEnd; i++) {
    const instance = traits[i];
    const queries = instance.queries;
    for (let j = 0; j < queries.length; j++) {
      const query = queries[j];
      if (query.reconciled === pass) continue;
      query.reconciled = pass;
      reconcileStaticQuery(ctx, entity, query);
    }
    if (instance.anchorRelations.length !== 0) reconcileAnchoredQueries(ctx, entity, instance, false);
    if (instance.trackingQueries.length !== 0) {
      reconcileTrackingQueries(ctx, entity, instance, readMembershipChange(entity, instance));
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

/**
 * The reconcile phase of every pair write. The entity lost the previous target, gained the new
 * one, or both, and `kept` tells whether it held the relation before the write and still does.
 */
export function reconcileRelationMove(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  previous: Entity | undefined,
  target: Entity | undefined,
  kept: boolean
): void {
  if (instance.subscribedQueryCount && ctx.queryRoot === undefined) {
    return batchQueryUpdates(ctx, entity, reconcileRelationMove, instance, previous, target, kept);
  }
  if (previous !== undefined)
    reconcileRelationQueries(ctx, instance, entity, previous, 'remove', false);
  if (target === undefined) {
    if (!kept) instance.reconcileMembership?.(ctx, entity, instance, 'remove');
    return;
  }
  // The pair check below also updates anchored queries.
  if (!kept && (instance.queries.length || instance.trackingQueries.length)) {
    instance.reconcileMembership?.(ctx, entity, instance, 'add');
  }
  reconcileRelationQueries(ctx, instance, entity, target, 'add', false);
  if (kept && instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, 'add');
  }
}

/** The reconcile phase of taking a key. The entity gained the trait, or moved from a previous key. */
export function reconcileIdentifierAssignment(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  pair: IdentifierPair,
  previous: IdentifierKey | undefined
) {
  if (ctx.queryRoot === undefined && ctx.subscribedQueryCount) {
    return batchQueryUpdates(ctx, entity, reconcileIdentifierAssignment, data, pair, previous);
  }
  if (previous === undefined) data.reconcileMembership?.(ctx, entity, data, 'add');
  if (data.identifier!.queries.size !== 0) {
    if (previous !== undefined) reconcileKeyQueries(ctx, entity, data, previous);
    reconcileKeyQueries(ctx, entity, data, pair.target);
  }
  if (previous !== undefined) {
    if (data.trackingQueries.length !== 0) refreshTrackingQueries(ctx, entity, data);
    markTraitChanged(ctx, entity, data);
  }
}

/** The reconcile phase of giving up a key, for the queries of the trait and of the key. */
export function reconcileIdentifierRemoval(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  target: IdentifierKey
) {
  if (ctx.queryRoot === undefined && ctx.subscribedQueryCount) {
    return batchQueryUpdates(ctx, entity, reconcileIdentifierRemoval, instance, target);
  }
  instance.reconcileMembership?.(ctx, entity, instance, 'remove');
  reconcileKeyQueries(ctx, entity, instance, target);
}

/** A dying entity only leaves the queries of an identifier and of the key it held. */
export function reconcileDyingIdentifier(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  target: IdentifierKey
) {
  batchQueryUpdates(ctx, entity, exitIdentifierQueries, instance, target);
}

function exitIdentifierQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  target: IdentifierKey
) {
  if (instance.reconcileMembership !== undefined) {
    reconcileDyingTraitQueries(ctx, entity, instance, undefined);
  }
  // A query of the key requires the key, so the entity can only leave it.
  reconcileKeyQueries(ctx, entity, instance, target);
}
