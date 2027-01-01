import { getMatchWords } from '../archetype/rows';
import { runHeldUpdates } from '../command/batch';
import type { WriteBatch } from '../command/types';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { IdentifierKey, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { hasTargetInPages } from '../relation/target-pages';
import { getRelationSources, getStoredRelationTargets } from '../relation/targets';
import {
  dropEntityMembership,
  holdEntityMembership,
  holdsTrait,
  stampTrait,
} from '../trait/membership';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { matchesArchetype } from './archetypes';
import {
  batchQueryUpdates,
  dropPairNotes,
  notifyQuerySubscribers,
  queueQueryEvent,
  queueQueryRecheck,
} from './updates';
import {
  diffQueryMasks,
  matchesMaskWord,
  matchesQuery,
  matchesQueryFilters,
  matchesQueryWithFilters,
  readHeld,
} from './matching';
import { addEntityToQuery, removeEntityFromQuery } from './membership';
import { refreshTrackingWrite } from './tracking';
import type { EventType, QueryInstance, ResolvedRelationFilter, TargetShape } from './types';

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
  bit: number,
  eid = getEntityId(entity),
  words?: number[]
) {
  if (ctx.destroying === entity) {
    releaseDyingMatch(ctx, query, entity);
    return;
  }
  if (words === undefined) words = getMatchWords(ctx.archetypes, eid);
  const diff = diffQueryMasks(query.masks, ctx.entityMasks, words, eid, flips, generation, bit);
  if (diff !== 0) notifyTransition(query, entity, diff > 0);
}

/** The first trait a query reads reports the exit against the intact membership snapshot. */
function releaseDyingMatch(ctx: WorldContext, query: QueryInstance, entity: Entity) {
  if (query.exitedAt === ctx.destroyId) return;
  query.exitedAt = ctx.destroyId;
  if (matchesArchetype(query.masks, ctx.dyingHeld)) notifyTransition(query, entity, false);
}

/** Tells of an entity that entered or left a query without a list. */
function notifyTransition(query: QueryInstance, entity: Entity, entered: boolean) {
  query.version++;
  if ((entered ? query.addSubscriptions : query.removeSubscriptions) !== null) {
    notifyQuerySubscribers(query, entity, entered);
  }
  if (query.targetShapes !== null) tellShapes(query, entity, entered);
}

/**
 * Tells the watched queries of a list of traits that an entity entered them or left them, with
 * every trait of the list at once. See getWatchers. Several are told as one update, so each has
 * counted the entity before any subscriber runs.
 */
export function tellWatchers(
  ctx: WorldContext,
  entity: Entity,
  instances: TraitInstance[],
  slots: number[],
  entered: boolean
) {
  if (slots.length === 2) notifyTransition(instances[slots[0]].queries[slots[1]], entity, entered);
  else if (slots.length !== 0)
    batchQueryUpdates(ctx, entity, tellEachWatcher, instances, slots, entered);
}

function tellEachWatcher(
  _ctx: WorldContext,
  entity: Entity,
  instances: TraitInstance[],
  slots: number[],
  entered: boolean
) {
  for (let i = 0; i < slots.length; i += 2) {
    // A dependent can drop a query, which shortens the list.
    const query = instances[slots[i]].queries[slots[i + 1]];
    if (query !== undefined) notifyTransition(query, entity, entered);
  }
}

/** Tells the subscribers of the targets of a query's shapes. Out of line, as few queries have any. */
function tellShapes(query: QueryInstance, entity: Entity, entered: boolean) {
  const ctx = query.ctx;
  const shapes = query.targetShapes!;
  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i];
    if (shape.subscribed === 0) continue;
    // The write need not tell this shape again when it ends.
    const pending = ctx.pendingShapes;
    const at = pending.indexOf(shape);
    if (at !== -1) {
      const last = pending.pop()!;
      if (at !== pending.length) pending[at] = last;
    }
    tellTargets(ctx, shape, entity, !entered, entered);
  }
}

/**
 * Notes a target that the write in progress took from its entity or gave it, for the shapes of
 * the relation that have subscribers. Only the first note of a target is kept, since it says
 * whether the entity held the target before the write. The first note of a relation has its
 * shapes wait to be told when the write ends.
 */
function notePair(ctx: WorldContext, instance: TraitInstance, target: Entity, heldBefore: 0 | 1) {
  const notes = ctx.pairNotes;
  let noted = false;
  for (let i = 0; i < notes.length; i += 3) {
    if (notes[i] !== instance) continue;
    if (notes[i + 1] === target) return;
    noted = true;
  }
  if (!noted) {
    const shapes = instance.subscribedShapes;
    for (let i = 0; i < shapes.length; i++) ctx.pendingShapes.push(shapes[i]);
  }
  notes.push(instance, target, heldBefore);
}

/** The targets a dying entity had are no longer stored, so they are noted as a write notes them. */
function noteDyingPairs(
  ctx: WorldContext,
  instance: TraitInstance,
  targets: Entity | readonly Entity[]
) {
  if (typeof targets === 'number') return notePair(ctx, instance, targets, 1);
  for (let i = 0; i < targets.length; i++) notePair(ctx, instance, targets[i], 1);
}

/**
 * Ends the notes of a write. A shape that is still to be told has a query the write did not
 * change, so its entity passes the other terms now as it did before.
 */
function tellPendingShapes(ctx: WorldContext, entity: Entity) {
  const pending = ctx.pendingShapes;
  while (pending.length !== 0) {
    const shape = pending.pop()!;
    if (matchesQuery(ctx, shape.query, entity)) tellTargets(ctx, shape, entity, true, true);
  }
  dropPairNotes(ctx);
}

/**
 * Tells the subscribers of each target what a write did to an entity, from whether the entity
 * passed the shape's query before the write and whether it passes now. A note says whether the
 * entity held its target before, and the relation says which targets it holds now. A target
 * without a note was held before and is held now. Exits are told before enters, as a new target
 * takes the place of the last.
 */
function tellTargets(
  ctx: WorldContext,
  shape: TargetShape,
  entity: Entity,
  was: boolean,
  is: boolean
) {
  const relation = shape.relation;
  const notes = ctx.pairNotes;
  const pages = relation.relationTargets;
  const exclusive = relation.context.relation![$internal].exclusive;
  const held = getStoredRelationTargets(relation, entity);
  const count = typeof held === 'number' ? 1 : held.length;
  for (let pass = 0; pass < 2; pass++) {
    const entering = pass === 1;
    for (let i = 0; i < notes.length; i += 3) {
      if (notes[i] !== relation) continue;
      const target = notes[i + 1] as Entity;
      const before = was && notes[i + 2] === 1;
      const after = is && hasTargetInPages(pages, entity, target, exclusive);
      if (before !== after && after === entering) tellTarget(shape, target, entity, entering);
    }
    if (was === is || is !== entering) continue;
    for (let i = 0; i < count; i++) {
      const target = typeof held === 'number' ? held : held[i];
      let noted = false;
      for (let n = 0; n < notes.length; n += 3) {
        if (notes[n] === relation && notes[n + 1] === target) noted = true;
      }
      if (!noted) tellTarget(shape, target, entity, entering);
    }
  }
}

function tellTarget(shape: TargetShape, target: Entity, entity: Entity, entered: boolean) {
  const id = getEntityId(target);
  const subscriptions = shape.subscriptions![id >>> 10]?.[id & 1023];
  // A pair can outlive its target within one destroy, when the id may have a new entity.
  if (subscriptions === undefined || subscriptions.target !== target) return;
  const subs = entered ? subscriptions.add : subscriptions.remove;
  if (subs !== null) queueQueryEvent(shape.query.ctx, subs, entity);
}

/**
 * Tells the queries of a move that changed several traits at once. A query without a list hears
 * of the whole move once and the others hear of it trait by trait. When a subscriber hears and
 * some query keeps entities, they all reconcile before any event is delivered.
 */
export function reconcileMove(
  ctx: WorldContext,
  entity: Entity,
  added: TraitInstance[],
  removed: TraitInstance[]
): void {
  if (ctx.subscribedQueryCount !== 0 && ctx.queryRoot === undefined) {
    // Most moves change no trait a subscriber reads, and this count is all they pay to say so.
    let subscribed = 0;
    for (let i = 0; i < added.length; i++) subscribed += added[i].subscribedQueryCount;
    for (let i = 0; i < removed.length; i++) subscribed += removed[i].subscribedQueryCount;
    if (subscribed !== 0 && hasKeptQueries(added, removed)) {
      return batchQueryUpdates(ctx, entity, reconcileMove, added, removed);
    }
  }
  reconcileMovedQueries(ctx, entity, added, removed);
  const multi = added.length + removed.length > 1;
  let seen = 0;
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    if (
      instance.keptQueryCount !== 0 ||
      instance.trackingQueries.length !== 0 ||
      instance.anchorRelations.length !== 0
    ) {
      if (multi && seen === 0) seen = ++ctx.moveId;
      reconcileListedQueries(ctx, entity, instance, 'remove', seen);
    }
  }
  for (let i = 0; i < added.length; i++) {
    const instance = added[i];
    if (
      instance.keptQueryCount !== 0 ||
      instance.trackingQueries.length !== 0 ||
      instance.anchorRelations.length !== 0
    ) {
      if (multi && seen === 0) seen = ++ctx.moveId;
      reconcileListedQueries(ctx, entity, instance, 'add', seen);
    }
  }
}

/** Whether a query that keeps entities reads a trait of a move. */
function hasKeptQueries(added: TraitInstance[], removed: TraitInstance[]): boolean {
  for (let n = 0; n < 2; n++) {
    const instances = n === 0 ? removed : added;
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      if (
        instance.keptQueryCount !== 0 ||
        instance.trackingQueries.length !== 0 ||
        instance.anchorRelations.length !== 0
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Tells the watched queries without a list of a move that changed several traits at once. Each
 * is reached once, however many of its traits changed, and compares the entity before the whole
 * move with the entity after it.
 */
function reconcileMovedQueries(
  ctx: WorldContext,
  entity: Entity,
  added: TraitInstance[],
  removed: TraitInstance[]
) {
  let flips: number[] | undefined;
  let id = 0;
  let eid = 0;
  let words: number[] | undefined;
  for (let n = 0; n < 2; n++) {
    const instances = n === 0 ? removed : added;
    for (let i = 0; i < instances.length; i++) {
      // A relation filter can keep the matches of a query that has no list of its own.
      const queries = instances[i].queries;
      for (let q = 0; q < queries.length; q++) {
        const query = queries[q];
        if (query.listed) continue;
        if (flips === undefined) {
          flips = markMoveFlips(ctx, added, removed);
          id = ++ctx.moveId;
          eid = getEntityId(entity);
          words = getMatchWords(ctx.archetypes, eid);
        }
        if (query.seenAt === id) continue;
        query.seenAt = id;
        reconcileUnlisted(ctx, query, entity, flips, 0, 0, eid, words);
      }
    }
  }
}

/** The bits a move flipped, by mask generation. Only a move a watched query hears needs them. */
function markMoveFlips(ctx: WorldContext, added: TraitInstance[], removed: TraitInstance[]) {
  const flips = clearFlips(ctx);
  for (let i = 0; i < removed.length; i++) flips[removed[i].generationId] |= removed[i].bitflag;
  for (let i = 0; i < added.length; i++) flips[added[i].generationId] |= added[i].bitflag;
  return flips;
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
    if (!query.listed) reconcileUnlisted(ctx, query, entity, null, generation, bit);
    else reconcileStaticQuery(ctx, entity, query);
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
    if (query.filters?.keepStaticMatches) {
      query.tracking!.refreshMembership(ctx, query, entity);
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
export function reconcileKeyQueries(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  key: IdentifierKey
) {
  const queries = data.identifier!.queries.get(key);
  if (queries !== undefined) reconcileQueries(ctx, entity, queries, -1, 0);
}

/** Replacement changes key-filtered tracking queries while presence stays the same. */
export function refreshTrackingQueries(ctx: WorldContext, entity: Entity, data: TraitInstance) {
  for (const query of data.trackingQueries) {
    if (query.identifierFilters !== undefined) query.tracking!.refreshMembership(ctx, query, entity);
  }
}

/**
 * Tells the queries that hear of a write. A lone query that is one value test rechecks the
 * entity by itself. Several updates share a batch, so their events follow every update.
 */
export function reconcileChange(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  target?: Entity
) {
  const queries = data.valueQueries;
  const heard = data.changeWatchers.length + (queries === null ? 0 : queries.length);
  if (heard === 1 && queries !== null && target === undefined) {
    const reconcile = queries[0].filters!.reconcileWrite;
    if (reconcile !== null) return reconcile(entity);
  }
  if (data.subscribedQueryCount && (heard > 1 || target !== undefined)) {
    batchQueryUpdates(ctx, entity, reconcileChangedTracking, data, target);
  } else reconcileChangedTracking(ctx, entity, data, target);
}

/**
 * Tells of a write: the Changed queries that have listeners, the queries that test the value and
 * the queries that track the pair.
 */
export function reconcileChangedTracking(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  target?: Entity
) {
  refreshTrackingWrite(ctx, entity, data);
  if (data.valueQueries !== null) updateValueQueries(ctx, entity, data);
  if (target !== undefined && data.trackingQueries.length !== 0) {
    reconcileRelationQueries(ctx, data, entity, target, 'change', true);
  }
}

/**
 * Has each query that tests the trait's value test the entity again. A Changed query that reads
 * the trait has already done so for this write.
 */
function updateValueQueries(ctx: WorldContext, entity: Entity, data: TraitInstance) {
  const queries = data.valueQueries!;
  const watchers = data.changeWatchers;
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    const reconcile = query.filters!.reconcileWrite;
    if (reconcile !== null) reconcile(entity);
    else if (!query.isTracking) reconcileStaticQuery(ctx, entity, query);
    else if (!watchers.includes(query)) query.tracking!.refreshMembership(ctx, query, entity);
  }
}

/** Record both events before matching a tracking query against the final membership. */
export function reconcileMachine(
  ctx: WorldContext,
  entity: Entity,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  marker: TraitInstance | undefined
) {
  // Self-entry can replace the state value while preserving its trait.
  if (before === after && before?.trackingQueries.length === 0 && before.valueQueries === null)
    return;
  if (before !== after && !isQueried(before) && !isQueried(after) && !isQueried(marker)) return;
  batchQueryUpdates(ctx, entity, reconcileMachineQueries, before, after, marker, false);
}

/**
 * The same for a transition that is part of a multi-trait add. The queries without a list hear
 * of the traits it gave and took along with the rest of the add.
 */
export function reconcileBatchedMachine(
  ctx: WorldContext,
  entity: Entity,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  marker: TraitInstance | undefined
) {
  if (!isQueried(before) && !isQueried(after) && !isQueried(marker)) return;
  reconcileMachineQueries(ctx, entity, before, after, marker, true);
}

/** Some query reads the trait, so a change of it has membership to reconcile. */
function isQueried(instance: TraitInstance | undefined) {
  return (
    instance !== undefined &&
    (instance.queries.length !== 0 ||
      instance.trackingQueries.length !== 0 ||
      instance.anchorRelations.length !== 0)
  );
}

function reconcileMachineQueries(
  ctx: WorldContext,
  entity: Entity,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  marker: TraitInstance | undefined,
  heard: boolean
) {
  const changed = before !== after;
  let anchored = false;
  for (let i = 0; i < 3; i++) {
    const instance = i === 0 ? before : i === 1 ? after : marker;
    if (instance === undefined) continue;
    // The state entered is gained, and so is the machine with its first state. What is left
    // takes no stamp.
    if (i !== 0 && after !== undefined) stampTrait(ctx, instance, getEntityId(entity), 'add');
    if (changed && instance.anchorRelations.length !== 0) anchored = true;
  }
  // A query that reads two of the three is matched once. A write to the state the entity keeps
  // reaches only the queries that test its values.
  let flips: number[] | undefined;
  let seen = ++ctx.moveId;
  for (let i = changed ? 0 : 2; i < 3; i++) {
    const instance = !changed ? before : i === 0 ? before : i === 1 ? after : marker;
    if (instance === undefined) continue;
    const queries = changed ? instance.queries : instance.valueQueries;
    if (queries === null) continue;
    for (let q = 0; q < queries.length; q++) {
      const query = queries[q];
      if (query.seenAt === seen || (!changed && query.isTracking)) continue;
      query.seenAt = seen;
      if (!query.listed) {
        if (heard) continue;
        if (flips === undefined) {
          // Both states and the marker flipped, which is the whole change for a query without
          // a list.
          flips = clearFlips(ctx);
          for (let j = 0; j < 3; j++) {
            const flipped = j === 0 ? before : j === 1 ? after : marker;
            if (flipped !== undefined) flips[flipped.generationId] |= flipped.bitflag;
          }
        }
        reconcileUnlisted(ctx, query, entity, flips, 0, 0);
      } else reconcileStaticQuery(ctx, entity, query);
    }
  }
  seen = ++ctx.moveId;
  for (let i = 0; i < 3; i++) {
    const instance = i === 0 ? before : i === 1 ? after : marker;
    if (instance === undefined) continue;
    const tracking = instance.trackingQueries;
    for (let q = 0; q < tracking.length; q++) {
      const query = tracking[q];
      if (query.seenAt === seen) continue;
      query.seenAt = seen;
      query.tracking!.refreshMembership(ctx, query, entity, after, marker);
    }
  }
  if (anchored)
    for (let i = 0; i < 3; i++) {
      const instance = i === 0 ? before : i === 1 ? after : marker;
      if (instance !== undefined && instance.anchorRelations.length !== 0)
        reconcileAnchoredQueries(ctx, entity, instance, 0);
    }
}

/** Trait removal does not reach the static queries a destroyed entity satisfied without a trait. */
export function exitTraitlessQueries(ctx: WorldContext, entity: Entity) {
  const queries = ctx.notQueries;
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    if (!query.listed) releaseDyingMatch(ctx, query, entity);
    else if (!query.isTracking || query.watched) removeEntityFromQuery(query, entity);
  }
}

/**
 * Re-evaluate the anchored queries that read a trait after an event on a living entity. The
 * entity can only be in the ones anchored to a target it holds. A query already matched under the
 * id in seen is skipped, and 0 marks nothing.
 */
function reconcileAnchoredQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  seen: number
) {
  const relations = instance.anchorRelations;
  for (let r = 0; r < relations.length; r++) {
    const targets = getStoredRelationTargets(relations[r], entity);
    if (typeof targets === 'number') {
      reconcileTargetQueries(ctx, entity, targets, seen);
    } else {
      for (let i = 0; i < targets.length; i++) {
        reconcileTargetQueries(ctx, entity, targets[i], seen);
      }
    }
  }
}

/** Re-evaluate a living entity against the anchored queries that name a target. */
function reconcileTargetQueries(ctx: WorldContext, entity: Entity, target: Entity, seen: number) {
  const targetId = getEntityId(target);
  const queries = ctx.targetQueries[targetId >>> 10]?.[targetId & 1023];
  if (queries === undefined) return;
  for (let i = queries.length - 1; i >= 0; i--) {
    const query = queries[i];
    if (!query.anchored) continue;
    if (seen !== 0) {
      if (query.seenAt === seen) continue;
      query.seenAt = seen;
    }
    reconcileStaticQuery(ctx, entity, query);
  }
}

/**
 * A dying entity leaves the anchored queries that read a trait. It is only in the ones anchored
 * to a target it holds, and one pass over a relation leaves them all, whichever trait they read.
 * A relation that is leaving has taken its pairs out already, so it hands over the targets it had.
 */
function exitAnchoredQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  taken: Entity | readonly Entity[] | undefined
) {
  const relations = instance.anchorRelations;
  for (let r = 0; r < relations.length; r++) {
    const relation = relations[r];
    if (relation.exitedAt === ctx.destroyId) continue;
    relation.exitedAt = ctx.destroyId;
    const targets =
      taken !== undefined && relation === instance
        ? taken
        : getStoredRelationTargets(relation, entity);
    if (typeof targets === 'number') exitTargetQueries(ctx, entity, targets);
    else for (let i = 0; i < targets.length; i++) exitTargetQueries(ctx, entity, targets[i]);
  }
}

/** A dying entity leaves the anchored queries that name a target. */
function exitTargetQueries(ctx: WorldContext, entity: Entity, target: Entity) {
  const targetId = getEntityId(target);
  const queries = ctx.targetQueries[targetId >>> 10]?.[targetId & 1023];
  if (queries === undefined) return;
  for (let i = queries.length - 1; i >= 0; i--) {
    const query = queries[i];
    if (query.anchored) removeEntityFromQuery(query, entity);
  }
}

/**
 * Re-evaluate the queries that filter on or track the pairs of a relation after a pair event. A
 * pair write leaves static membership alone and only concerns tracking queries. Anchored queries
 * are not among them. The write that changed the pair matches those.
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
  if (instance.relationQueries.length !== 0 || instance.relationQueryIdentifiers !== undefined) {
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
  const queries = instance.relationQueries;
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    if (query.isTracking) {
      query.tracking!.refreshPair(ctx, query, entity, instance.trait.id, target, eventType);
    } else if (!trackingOnly) queueQueryRecheck(ctx, query.inputs!, entity);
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

/** A dying entity only leaves queries. Losing a forbidden trait or pair must not let it enter one. */
export function reconcileDyingTraitQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  targets: Entity | readonly Entity[] | undefined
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
  targets: Entity | readonly Entity[] | undefined
) {
  const noted = targets !== undefined && instance.subscribedShapes.length !== 0;
  if (noted) noteDyingPairs(ctx, instance, targets);
  exitQueries(ctx, entity, instance.queries);
  // A shape that was not told left with an earlier trait or never held the entity.
  if (noted) dropPairNotes(ctx);
  if (targets !== undefined) exitQueries(ctx, entity, instance.relationQueries);
  if (instance.anchorRelations.length !== 0) exitAnchoredQueries(ctx, entity, instance, targets);
  exitQueries(ctx, entity, instance.trackingQueries);
}

/**
 * Every query lets a dying entity go without matching it, since the row it would be matched against
 * still names what it held. A tracking query keeps entities only while somebody listens to it.
 */
function exitQueries(ctx: WorldContext, entity: Entity, queries: QueryInstance[]) {
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    if (!query.listed) releaseDyingMatch(ctx, query, entity);
    else if (!query.isTracking || query.watched) removeEntityFromQuery(query, entity);
  }
}

/** Dependent queries hold a subscription set too. */
export function hasQuerySubscriptions(query: QueryInstance) {
  return query.addSubscriptions !== null || query.removeSubscriptions !== null;
}

/**
 * Re-evaluate the queries that include a trait after an entity gained or lost it alone. When one
 * of several has a subscriber, those that keep entities reconcile before any event is delivered.
 * Queries that keep none are reconciled by the move itself, so their events are delivered in turn.
 */
export function reconcileTraitQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: 'add' | 'remove'
): void {
  if (
    instance.subscribedQueryCount !== 0 &&
    ctx.queryRoot === undefined &&
    (instance.anchorRelations.length !== 0 ||
      (instance.queries.length + instance.trackingQueries.length > 1 &&
        instance.keptQueryCount + instance.trackingQueries.length !== 0))
  ) {
    return batchQueryUpdates(ctx, entity, reconcileTraitQueries, instance, eventType);
  }
  if (instance.queries.length !== 0) {
    reconcileQueries(ctx, entity, instance.queries, instance.generationId, instance.bitflag);
  }
  if (instance.anchorRelations.length !== 0) {
    reconcileAnchoredQueries(ctx, entity, instance, 0);
  }
  if (instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, eventType);
  }
}

/**
 * The same for one trait of a move that changed several. The queries without a list have heard
 * of the whole move already, so only those that keep one are matched here. A caller that goes
 * through several traits passes the id it marks queries with, and a query already matched under
 * it is skipped. With 0 nothing is marked.
 */
function reconcileListedQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: 'add' | 'remove',
  seen: number
) {
  if (instance.keptQueryCount !== 0) {
    const queries = instance.queries;
    const count = queries.length;
    for (let i = 0; i < count; i++) {
      const query = queries[i];
      if (query === undefined) break;
      if (!query.listed) continue;
      if (seen !== 0) {
        if (query.seenAt === seen) continue;
        query.seenAt = seen;
      }
      reconcileStaticQuery(ctx, entity, query);
    }
  }
  if (instance.anchorRelations.length !== 0) {
    reconcileAnchoredQueries(ctx, entity, instance, seen);
  }
  if (instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, eventType);
  }
}

export function reconcileTrackingQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  eventType: 'add' | 'remove'
) {
  stampTrait(ctx, instance, getEntityId(entity), eventType);
  const { trackingQueries, loss } = instance;
  if (loss !== undefined && loss.trackingQueries.length !== 0) {
    reconcileLoss(ctx, entity, loss, eventType);
  }
  const gained = eventType === 'add' ? instance : loss;
  for (let i = 0; i < trackingQueries.length; i++) {
    const query = trackingQueries[i];
    query.tracking!.refreshMembership(ctx, query, entity, gained);
  }
}

/**
 * Has an entity gain the loss tag of a trait it lost and give it up when it gains the trait back.
 * A Removed query is told with the trait, so only the plain queries of the tag are told here. A
 * dying entity never comes here, so destroy leaves no tag.
 */
function reconcileLoss(
  ctx: WorldContext,
  entity: Entity,
  loss: TraitInstance,
  eventType: 'add' | 'remove'
) {
  const eid = getEntityId(entity);
  const held = holdsTrait(ctx, eid, loss);
  if (eventType === 'remove') {
    stampTrait(ctx, loss, eid, 'add');
    // Nobody takes the tag back while no query reads it, so one can be left from an earlier reader.
    if (held) return;
    holdEntityMembership(eid, loss);
  } else if (held) dropEntityMembership(eid, loss);
  else return;
  reconcileQueries(ctx, entity, loss.queries, loss.generationId, loss.bitflag);
  if (loss.anchorRelations.length !== 0) reconcileAnchoredQueries(ctx, entity, loss, 0);
}

/**
 * The reconcile phase of a batch. No write of a batch touches a query, so this is the one place
 * its queries change. One update scope covers the whole batch, so each query reports the entity
 * at most once.
 */
export function reconcileBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  flippedStart: number,
  updateStart: number
) {
  if (ctx.subscribedQueryCount) {
    batchQueryUpdates(
      ctx,
      entity,
      reconcileBatchWrites,
      batch,
      traitStart,
      flippedStart,
      updateStart
    );
  } else reconcileBatchWrites(ctx, entity, batch, traitStart, flippedStart, updateStart);
}

/* A new entity has no previous match, including for queries with only negative terms. */
export function reconcileSpawn(ctx: WorldContext, entity: Entity, batch: WriteBatch) {
  batchQueryUpdates(ctx, entity, reconcileBatchWrites, batch, 0, 0, 0, true);
}

/**
 * Membership is final here, so nothing can match a query that the whole batch does not. A query
 * without a list hears of the batch once, as a move tells it, and compares the entity before it
 * with the entity after it. One that keeps a list is matched once as well. Whether a trait was
 * gained or lost is read from what the entity holds now.
 */
function reconcileBatchWrites(
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  flippedStart: number,
  updateStart: number,
  spawning = false
) {
  if (spawning && ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
  const updateEnd = batch.updateCount;
  if (updateEnd !== updateStart) runHeldUpdates(ctx, entity, batch.updates, updateStart, updateEnd);
  const { traits, flipped } = batch;
  const traitEnd = batch.traitCount;
  const flippedEnd = batch.flippedCount;
  let flips: number[] | undefined;
  let id = 0;
  for (let n = 0; n < 2; n++) {
    const instances = n === 0 ? traits : flipped;
    const end = n === 0 ? traitEnd : flippedEnd;
    for (let i = n === 0 ? traitStart : flippedStart; i < end; i++) {
      const queries = instances[i].queries;
      for (let q = 0; q < queries.length; q++) {
        const query = queries[q];
        if (query.listed || (spawning && query.traitless)) continue;
        if (flips === undefined) {
          flips = clearFlips(ctx);
          for (let j = traitStart; j < traitEnd; j++) {
            flips[traits[j].generationId] |= traits[j].bitflag;
          }
          for (let j = flippedStart; j < flippedEnd; j++) {
            flips[flipped[j].generationId] |= flipped[j].bitflag;
          }
          id = ++ctx.moveId;
        }
        if (query.seenAt === id) continue;
        query.seenAt = id;
        reconcileUnlisted(ctx, query, entity, flips, 0, 0);
      }
    }
  }
  // Membership is final, so a query that keeps a list and reads two of the traits is matched once.
  const seen = traitEnd - traitStart > 1 ? ++ctx.moveId : 0;
  const eid = getEntityId(entity);
  for (let i = traitStart; i < traitEnd; i++) {
    const instance = traits[i];
    reconcileListedQueries(
      ctx,
      entity,
      instance,
      holdsTrait(ctx, eid, instance) ? 'add' : 'remove',
      seen
    );
  }
  if (ctx.pairNotes.length !== 0) tellPendingShapes(ctx, entity);
}

/**
 * The reconcile phase of a pair write on its own. The entity lost the previous target, gained
 * the new one, or both, and `kept` tells whether it held the relation before the write and still
 * does.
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
  reconcileHeldRelationMove(ctx, entity, instance, previous, target, kept);
  if (ctx.pairNotes.length !== 0) tellPendingShapes(ctx, entity);
}

/**
 * The same for a pair write of a batch. The shapes it notes for are told when the batch has
 * been reconciled whole.
 */
export function reconcileHeldRelationMove(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  previous: Entity | undefined,
  target: Entity | undefined,
  kept: boolean
): void {
  if (instance.subscribedShapes.length !== 0) {
    if (previous !== undefined) notePair(ctx, instance, previous, 1);
    if (target !== undefined) notePair(ctx, instance, target, 0);
  }
  const anchored = instance.anchorRelations.length !== 0;
  if (previous !== undefined) {
    if (anchored) {
      // The entity no longer lists the target it lost, so the queries of that target are named.
      reconcileTargetQueries(ctx, entity, previous, 0);
      reconcileAnchoredQueries(ctx, entity, instance, 0);
    }
    reconcileRelationQueries(ctx, instance, entity, previous, 'remove', false);
  }
  if (target === undefined) {
    if (!kept) reconcileTraitQueries(ctx, entity, instance, 'remove');
    return;
  }
  if (!kept && (instance.queries.length || instance.trackingQueries.length)) {
    // The trait check matches the anchored queries as well.
    reconcileTraitQueries(ctx, entity, instance, 'add');
  } else if (anchored && previous === undefined) {
    // A write that lost a target has matched them above.
    reconcileAnchoredQueries(ctx, entity, instance, 0);
  }
  reconcileRelationQueries(ctx, instance, entity, target, 'add', false);
  if (kept && instance.trackingQueries.length !== 0) {
    reconcileTrackingQueries(ctx, entity, instance, 'add');
  }
}

/**
 * The reconcile phase of taking a key. The entity moved from a previous key, or gained the trait,
 * which `joins` says when the trait does not reconcile with the others of a batch.
 */
export function reconcileIdentifierAssignment(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  pair: IdentifierPair,
  previous: IdentifierKey | undefined,
  joins: boolean
) {
  if (ctx.queryRoot === undefined && ctx.subscribedQueryCount) {
    return batchQueryUpdates(ctx, entity, reconcileIdentifierAssignment, data, pair, previous, joins);
  }
  if (joins) reconcileTraitQueries(ctx, entity, data, 'add');
  if (data.identifier!.queries.size !== 0) {
    if (previous !== undefined) reconcileKeyQueries(ctx, entity, data, previous);
    reconcileKeyQueries(ctx, entity, data, pair.target);
  }
  if (previous !== undefined) {
    if (data.trackingQueries.length !== 0) refreshTrackingQueries(ctx, entity, data);
    // Membership already recorded a first assignment for Changed queries. A replacement is a write.
    data.version++;
    stampTrait(ctx, data, getEntityId(entity), 'change');
    refreshTrackingWrite(ctx, entity, data);
  }
}

/**
 * The reconcile phase of giving up a key, for the queries of the key and, when the trait does not
 * reconcile with the others of a batch, of the trait.
 */
export function reconcileIdentifierRemoval(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  target: IdentifierKey,
  leaves: boolean
) {
  if (ctx.queryRoot === undefined && ctx.subscribedQueryCount) {
    return batchQueryUpdates(ctx, entity, reconcileIdentifierRemoval, instance, target, leaves);
  }
  if (leaves) reconcileTraitQueries(ctx, entity, instance, 'remove');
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
  reconcileDyingTraitQueries(ctx, entity, instance, undefined);
  // A query of the key requires the key, so the entity can only leave it.
  reconcileKeyQueries(ctx, entity, instance, target);
}

/**
 * A target entering or leaving its filter can change the membership of each source. A source
 * holds the filtered pair while its target matches, so for a tracked pair the target entering or
 * leaving is the pair's add or remove event. For any other term it only changes whether the
 * source passes. Several sources reconcile before a subscriber of the query hears of any.
 */
export function bindTargetFilter(
  ctx: WorldContext,
  query: QueryInstance,
  pair: ResolvedRelationFilter,
  eventType: 'add' | 'remove'
) {
  const inputs = query.inputs!;
  const term = query.trackedTerms.find((term) => term.pair === pair);
  const apply = (_ctx: WorldContext, _root: null, sources: readonly Entity[]) => {
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (!query.isTracking) {
        // Outside a batch nothing waits on the answer, so the source is matched here.
        if (ctx.queryRoot !== undefined) queueQueryRecheck(ctx, inputs, source);
        else if (matchesQueryWithFilters(ctx, query, source)) addEntityToQuery(query, source);
        else removeEntityFromQuery(query, source);
      } else query.tracking!.refreshTarget(ctx, query, source, term, eventType);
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
 * The same for a query that is one required pair and nothing else. The target that entered or
 * left answers for each of its sources, and only a source with other targets has them searched.
 * Inside a batch another target started, several targets can change, so the sources wait.
 */
export function bindDirectTargetFilter(
  ctx: WorldContext,
  query: QueryInstance,
  relation: TraitInstance,
  pair: ResolvedRelationFilter
) {
  const inputs = query.inputs!;
  const matches = pair.targetQueryMatches!;
  const update = (
    _ctx: WorldContext,
    _root: null,
    sources: readonly Entity[],
    targetMatches: boolean
  ) => {
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (
        (targetMatches ||
          hasOtherMatchingTarget(getStoredRelationTargets(relation, source), matches)) &&
        matchesQuery(ctx, query, source)
      ) {
        addEntityToQuery(query, source);
      } else removeEntityFromQuery(query, source);
    }
  };
  return (target: Entity) => {
    const sources = getRelationSources(ctx, pair.relation, target);
    if (ctx.queryRoot !== undefined && ctx.queryRoot !== target) {
      for (let i = 0; i < sources.length; i++) queueQueryRecheck(ctx, inputs, sources[i]);
    } else if (ctx.queryRoot === undefined && sources.length > 1 && hasQuerySubscriptions(query)) {
      batchQueryUpdates(ctx, null, update, sources, matches.has(target));
    } else update(ctx, null, sources, matches.has(target));
  };
}

function hasOtherMatchingTarget(
  targets: Entity | readonly Entity[],
  matches: { has(entity: Entity): boolean }
) {
  if (typeof targets === 'number' || targets.length < 2) return false;
  for (let i = 0; i < targets.length; i++) if (matches.has(targets[i])) return true;
  return false;
}
