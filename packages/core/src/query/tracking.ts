import type { EntitySet } from './entity-set';
import { readArchetypeId, readRow } from '../archetype/entity-rows';
import { getMatchWords } from '../archetype/rows';
import { getEntityId } from '../entity/handle';
import { setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import {
  createStamps,
  endStamps,
  markNewStamps,
  readStamp,
  setStamp,
  startStamps,
} from '../trait/membership';
import type { Stamps, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { countArchetypeRows } from './archetypes';
import { queueQueryRecheck } from './updates';
import {
  hasFilterPair,
  matchesIdentifiers,
  matchesOrGroup,
  matchesQuery,
  matchesQueryFilters,
  matchesStaticMasks,
  matchesTrackedTerm,
} from './matching';
import { detachWalkedSet } from './membership';
import { getTrackingType, isTrackingModifier } from './modifiers';
import { isModifier } from './query';
import { ensureInlineQuery } from './registry';
import { countMarkedRows, readQueryEntities } from './sources';
import type {
  EventType,
  OrGroup,
  QueryInstance,
  QueryParameter,
  TrackedTerm,
  TrackingReader,
} from './types';

/**
 * A tracking query is a reader of stamps. Each of its tracking terms names something an entity
 * holds and an event. It passes for an entity that holds it and had the event after a read count:
 *
 *   Added    the trait or pair was gained
 *   Changed  the trait or pair was gained or written
 *   Removed  the loss tag of the trait was gained
 *
 * Losing a trait is not an event of its own. A living entity holds the trait's loss tag from when
 * it loses the trait until it gains it back.
 *
 * The count is the one at which the reader last reported that entity. For an entity it has never
 * reported, it is the count the reader was created at, so what happened since is held for the
 * entity until it is reported. Entities that pass the reader's static terms when it is created
 * are the exception. They are tested against a count below every stamp once, which offers the
 * reader what they held before it existed. A loss from before then is not offered.
 *
 * A run reads the reader's batch. A query with enter or exit subscribers also keeps, between
 * runs, the entities it would report now, so they hear of a change when it happens.
 *
 * A reader of required traits marks the entities to test on its next run. A match needs an event
 * the reader has not reported and every other term to pass. So it marks an entity whenever it is
 * told of one of its terms while such an event waits. It is not told of plain writes. A Changed
 * reader checks the stamps when the trait revision says a write was possible.
 */

/**
 * Makes a new tracking query a reader. The stamps it reads start here, with the traits and pairs
 * its candidates hold now counted as gained. The candidates of a query with an identifier term
 * are the owners of the key.
 */
export function createTrackingReader(
  ctx: WorldContext,
  query: QueryInstance,
  candidates: readonly Entity[],
  count: number
) {
  const plain = findCandidateTerms(query.parameters);
  const born = ctx.reads;
  const seen = createStamps();
  query.reader = {
    born,
    last: 0,
    seen,
    candidates: plain === null ? null : ensureInlineQuery(ctx, plain),
    first: null,
    changed: null,
    revision: 0,
    marks: [],
    marked: 0,
    additional: null,
  };
  const terms = query.trackedTerms;
  for (const term of terms) {
    if (term.instance.trait[$internal].lossOf !== undefined) term.from = born;
    if (term.pair === null) term.stamps = startStamps(ctx, term.instance, term.type);
  }
  if (plain !== null) bindTrackingStamps(query, query.reader);
  // Removed terms have no past to offer, so a reader with no other starts with nothing.
  if (terms.every((term) => term.from !== 0)) count = 0;
  for (let c = 0; c < count; c++) {
    const entity = candidates[c];
    if (query.identifierFilters !== undefined && !matchesQuery(ctx, query, entity)) continue;
    const eid = getEntityId(entity);
    const words = getMatchWords(ctx.archetypes, eid);
    if (!matchesStaticMasks(query.masks, ctx.entityMasks, words, eid >>> 10, (eid & 1023) << 2)) {
      continue;
    }
    // An Or without a tracked alternative is a static term too.
    if (query.filters !== null && !matchesStaticGroups(ctx, query.filters.orGroups, entity, eid)) {
      continue;
    }
    // Any stamp is at least one, so this offers the entity's whole history at the first run.
    setStamp(seen, eid, 0.5);
    for (const { pair, stamps } of terms) {
      if (pair !== null && hasFilterPair(ctx, entity, pair)) setStamp(stamps, eid, born);
    }
  }
  // Creating a reader counts as a read, so what happens next is later than what it was offered.
  ctx.reads = born + 1;
}

function matchesStaticGroups(ctx: WorldContext, groups: OrGroup[], entity: Entity, eid: number) {
  const words = getMatchWords(ctx.archetypes, eid);
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (group.tracking.length === 0 && !matchesOrGroup(ctx, group, entity, eid, words, 0)) {
      return false;
    }
  }
  return true;
}

/**
 * The plain terms every entity of a batch passes. An Added or Changed modifier means the entity
 * holds what it names. An Or with tracked alternatives says nothing an ordinary query can test,
 * so it is left to the stamps. Null when nothing is left.
 */
function findCandidateTerms(params: QueryParameter[]): QueryParameter[] | null {
  const plain: QueryParameter[] = [];
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (!isModifier(param)) {
      plain.push(param);
      continue;
    }
    if (getTrackingType(param) !== null) {
      plain.push(...param.traits);
      if (param.pairs !== null) plain.push(...param.pairs);
    } else if (param.modifiers === null || !param.modifiers.some(isTrackingModifier)) {
      plain.push(param);
    }
  }
  return plain.length === 0 ? null : plain;
}

/**
 * Plain candidates already hold every required trait, so a reader of gained traits or of one
 * written trait reads their stamps alone. Writes to separate Changed traits can arrive without
 * touching the first trait's block, and Removed beside Added reads from another count, so those
 * readers still use the general matcher.
 */
function bindTrackingStamps(query: QueryInstance, reader: TrackingReader) {
  if (query.identifierFilters !== undefined || query.filters !== null) return;
  const terms = query.trackedTerms;
  const [first, ...others] = terms;
  if (terms.length > 1 && terms.some((term) => term.type !== 'add' || term.from !== first.from)) {
    return;
  }
  reader.first = first.stamps;
  if (first.type === 'change') reader.changed = first.instance;
  if (others.length !== 0) reader.additional = others.map((term) => term.stamps);
}

function remainingAdded(stamps: Stamps[], eid: number, since: number) {
  for (let i = 0; i < stamps.length; i++) {
    if (readStamp(stamps[i], eid) <= since) return false;
  }
  return true;
}

/**
 * Whether every term of the query holds for an entity against a count. Each required tracker
 * holds in full. A tracked alternative is tested with the Or it belongs to.
 */
function matchesTerms(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  eid: number,
  since: number
): boolean {
  if (
    query.identifierFilters !== undefined &&
    !matchesIdentifiers(ctx, entity, query.identifierFilters)
  ) {
    return false;
  }
  if (query.traitInstances.length === 0) return false;
  const terms = query.trackedTerms;
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    if (term.required && !matchesTrackedTerm(ctx, term, entity, eid, since)) return false;
  }
  const words = getMatchWords(ctx.archetypes, eid);
  return (
    matchesStaticMasks(query.masks, ctx.entityMasks, words, eid >>> 10, (eid & 1023) << 2) &&
    (query.filters === null || matchesQueryFilters(ctx, query, entity, since))
  );
}

/** Whether the query would report the entity now. */
export function matchesTrackingQuery(ctx: WorldContext, query: QueryInstance, entity: Entity) {
  const { seen, born, first, additional, candidates } = query.reader!;
  const eid = getEntityId(entity);
  const since = readStamp(seen, eid) || born;
  if (first === null) return matchesTerms(ctx, query, entity, eid, since);
  // The candidate masks test the tracked traits and the plain terms together.
  return (
    readStamp(first, eid) > since &&
    (additional === null || remainingAdded(additional, eid, since)) &&
    matchesQuery(ctx, candidates!, entity)
  );
}

/**
 * Lists come in runs of one entity page. Keep the first stamp page for the run and check
 * additional stamps only for entities that pass the first test.
 */
function testCandidates(
  ctx: WorldContext,
  query: QueryInstance,
  dense: readonly Entity[],
  length: number,
  into: EntitySet
) {
  const { born, seen, first, additional } = query.reader!;
  if (first === null) {
    // Few entities had an event, so a tracked Or is tested before every other term.
    const tracked = query.filters?.orGroups.find((group) => group.tracking.length !== 0);
    for (let i = 0; i < length; i++) {
      const entity = dense[i];
      const eid = getEntityId(entity);
      const since = readStamp(seen, eid) || born;
      if (tracked !== undefined) {
        const words = getMatchWords(ctx.archetypes, eid);
        if (!matchesOrGroup(ctx, tracked, entity, eid, words, since)) continue;
      }
      if (matchesTerms(ctx, query, entity, eid, since)) into.add(entity);
    }
    return;
  }
  let pageId = -1;
  let stampPage: Float64Array | undefined;
  let seenPage: Float64Array | undefined;
  for (let i = 0; i < length; i++) {
    const entity = dense[i];
    const eid = getEntityId(entity);
    if (eid >>> 10 !== pageId) {
      pageId = eid >>> 10;
      stampPage = first[pageId];
      seenPage = seen[pageId];
    }
    if (stampPage === undefined) continue;
    const reported = seenPage === undefined ? 0 : seenPage[eid & 1023];
    const since = reported !== 0 ? reported : born;
    if (stampPage[eid & 1023] <= since) continue;
    if (additional === null || remainingAdded(additional, eid, since)) into.add(entity);
  }
}

/**
 * Tests the marked entities and clears the marks. Entities of one archetype share the answer of
 * the candidate query, unless it tests every row.
 */
function testMarked(
  ctx: WorldContext,
  reader: TrackingReader,
  first: Stamps,
  candidates: QueryInstance,
  into: EntitySet
) {
  const { born, seen, marks, additional } = reader;
  const { byId, rows, leavingId } = ctx.archetypes;
  const byRow = candidates.rowFilter !== null;
  let tested = -1;
  let passes = false;
  let entities: Entity[] = byId[0].entities;
  // An entity is marked only where its trait has a stamp, so the pages of stamps cover the marks.
  const held = first.held;
  for (let h = 0; h < held.length; h++) {
    const pageId = held[h];
    const marked = marks[pageId];
    if (marked === undefined) continue;
    const page = first[pageId];
    const seenPage = seen[pageId];
    for (let words = marked[32] | 0; words !== 0; words &= words - 1) {
      const word = 31 - Math.clz32(words & -words);
      for (let bits = marked[word] | 0; bits !== 0; bits &= bits - 1) {
        const slot = (word << 5) | (31 - Math.clz32(bits & -bits));
        const eid = (pageId << 10) | slot;
        const reported = seenPage === undefined ? 0 : seenPage[slot];
        const since = reported !== 0 ? reported : born;
        if (page[slot] <= since) continue;
        // A destroyed entity has no row and reads as the archetype of none.
        const archetype = readArchetypeId(rows, eid);
        if (archetype === 0 || eid === leavingId) continue;
        if (additional !== null && !remainingAdded(additional, eid, since)) continue;
        const row = readRow(rows, eid);
        if (archetype !== tested || byRow) {
          tested = archetype;
          entities = byId[archetype].entities;
          passes = matchesQuery(ctx, candidates, entities[row]);
        }
        if (passes) into.add(entities[row]);
      }
      marked[word] = 0;
    }
    marked[32] = 0;
  }
}

/** Clears the marks of every page of stamps, which are all the pages that can hold one. */
function clearMarks(marks: Uint32Array[], held: number[]) {
  for (let h = 0; h < held.length; h++) marks[held[h]]?.fill(0);
}

/**
 * Reads the reader's batch into a set. It tests the entities of a plain query made from the
 * terms every match passes, in the lists that query's archetypes already keep, or every live
 * entity when there are no such terms. After the first run it tests only the marked entities while
 * they are fewer than half of those lists. Reporting advances each entity's read count.
 */
function readTrackingBatch(ctx: WorldContext, query: QueryInstance, into: EntitySet) {
  const reader = query.reader!;
  let candidates = reader.candidates;
  if (candidates === null) {
    testCandidates(ctx, query, ctx.entityIndex.dense, ctx.entityIndex.aliveCount, into);
  } else {
    // A query that names a target is dropped when the target dies, and made again on demand.
    if (candidates.dropped) {
      candidates = reader.candidates = ensureInlineQuery(ctx, findCandidateTerms(query.parameters)!);
    }
    const nodes = candidates.nodes;
    const first = reader.first;
    const revision = reader.changed?.version ?? 0;
    const checkWrites = revision !== reader.revision;
    if (checkWrites) reader.revision = revision;
    let limit = 0;
    if (first !== null && reader.last !== 0) {
      // A filter change can make an earlier write eligible without a new write.
      if (!checkWrites && reader.marked === 0) return;
      const byRow = candidates.rowFilter !== null;
      const count = byRow ? countMarkedRows(candidates) : countArchetypeRows(nodes!);
      // The search reads at least eight stamps a page. A shorter list is tested whole.
      if (!checkWrites || count > first.held.length << 3) limit = (count >> 1) + 1;
      if (checkWrites && reader.marked < limit) {
        reader.marked += markNewStamps(first, reader.last, reader.marks, limit);
        if (reader.marked === 0) return;
      }
    }
    if (reader.marked < limit) {
      testMarked(ctx, reader, first!, candidates, into);
    } else {
      if (reader.marked !== 0) clearMarks(reader.marks, first!.held);
      if (nodes !== null && candidates.rowFilter === null && ctx.archetypes.leaving === undefined) {
        for (let n = 0; n < nodes.length; n++) {
          const entities = nodes[n].entities;
          testCandidates(ctx, query, entities, entities.length, into);
        }
      } else {
        const { dense, length } = readQueryEntities(candidates);
        testCandidates(ctx, query, dense, length, into);
      }
    }
    reader.marked = 0;
  }
  const now = ctx.reads;
  const seen = reader.seen;
  const batch = into.dense;
  for (let i = 0; i < into.length; i++) setStamp(seen, getEntityId(batch[i]), now);
  reader.last = now;
  ctx.reads = now + 1;
}

/** Live views always read the same set. Open iterators keep the array they started with. */
export function consumeTrackingBatch(query: QueryInstance) {
  if (query.iterating !== 0) return;
  const exposed = query.exposed;
  exposed.clear();
  if (query.readers !== 0) detachWalkedSet(query);
  query.entities.clear();
  query.layoutCache = null;
  query.version++;
  readTrackingBatch(query.ctx, query, exposed);
  // Reading consumes the tracked branches of an Or. A plain branch can still hold membership.
  if (query.watched && query.filters?.keepStaticMatches) {
    for (let i = 0; i < exposed.length; i++) {
      const entity = exposed.dense[i];
      if (matchesTrackingQuery(query.ctx, query, entity)) query.entities.add(entity);
    }
  }
}

/**
 * Marks an entity that has an event the reader has not reported. It may pass every term now,
 * whichever of them the news was about.
 */
export function markTrackingReader(query: QueryInstance, eid: number) {
  const reader = query.reader!;
  const first = reader.first;
  if (first === null) return;
  const stamp = readStamp(first, eid);
  if (stamp <= reader.last && stamp <= (readStamp(reader.seen, eid) || reader.born)) return;
  const page = reader.marks[eid >>> 10] ?? setPage(reader.marks, eid >>> 10, new Uint32Array(33));
  const word = (eid & 1023) >> 5;
  const bit = 1 << (eid & 31);
  if ((page[word] & bit) !== 0) return;
  page[word] |= bit;
  page[32] |= 1 << word;
  reader.marked++;
}

/** Readers find writes in the stamp blocks. Only subscribers need the event now. */
export function refreshTrackingWrite(ctx: WorldContext, entity: Entity, data: TraitInstance) {
  const watchers = data.changeWatchers;
  for (let i = 0; i < watchers.length; i++) queueQueryRecheck(ctx, watchers[i].inputs!, entity, true);
}

/** A gain or a filter change can make an unreported event ready for the next read. */
function refreshTrackingQuery(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  tracked: boolean
) {
  markTrackingReader(query, getEntityId(entity));
  if (query.watched) queueQueryRecheck(ctx, query.inputs!, entity, tracked);
}

/** A gain counts for both Added and Changed. A plain filter only affects membership. */
export function refreshTrackingMembership(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  gained?: TraitInstance,
  alsoGained?: TraitInstance
) {
  const tracked =
    query.watched &&
    gained !== undefined &&
    (tracksTrait(query, gained) || (alsoGained !== undefined && tracksTrait(query, alsoGained)));
  refreshTrackingQuery(ctx, query, entity, tracked);
}

/**
 * Every pair can affect membership. Only an event that stamps a tracked pair can repeat an entry.
 */
export function refreshTrackingPair(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  traitId: number,
  target: Entity,
  type: EventType
) {
  if (type === 'remove') return refreshTrackingQuery(ctx, query, entity, false);
  let tracked = false;
  const terms = query.trackedTerms;
  for (let i = 0; i < terms.length; i++) {
    const { pair, type: read, instance, stamps } = terms[i];
    // An Added query reads gains alone. A Changed query reads gains and writes.
    if (pair === null || (read === 'add' && type !== 'add')) continue;
    if (instance.trait.id !== traitId) continue;
    const matches = pair.targetQueryMatches;
    if (matches !== undefined ? matches.has(target) : pair.target === target) {
      setStamp(stamps, getEntityId(entity), ctx.reads);
      tracked = true;
    }
  }
  refreshTrackingQuery(ctx, query, entity, tracked);
}

/** A target entering its filter counts as a gain of the filtered pair. */
export function refreshTrackingTarget(
  ctx: WorldContext,
  query: QueryInstance,
  source: Entity,
  term: TrackedTerm | undefined,
  type: 'add' | 'remove'
) {
  const tracked = term !== undefined && type === 'add';
  if (tracked) setStamp(term.stamps, getEntityId(source), ctx.reads);
  refreshTrackingQuery(ctx, query, source, tracked);
}

/** Ends the tables of a trait that no tracking query reads any more. */
export function endUnreadStamps(instance: TraitInstance) {
  if (!isTracked(instance, 'add')) endStamps(instance, 'add');
  if (!isTracked(instance, 'change')) endStamps(instance, 'change');
}

function isTracked(instance: TraitInstance, type: EventType) {
  return instance.trackingQueries.some((query) => tracksTrait(query, instance, type));
}

function tracksTrait(query: QueryInstance, instance: TraitInstance, type?: EventType) {
  const terms = query.trackedTerms;
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    if (term.pair !== null || term.instance !== instance) continue;
    if (type === undefined || term.type === type) return true;
  }
  return false;
}
