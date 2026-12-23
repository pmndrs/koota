import type { SparseSet } from '@koota/collections';
import { getMatchWords } from '../archetype/rows';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import {
  countNewBlocks,
  isBlockSettled,
  readStamp,
  setStamp,
  startStamps,
  writeStamp,
} from '../trait/membership';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { queueQueryRecheck, recheckQuery } from './updates';
import {
  hasFilterPair,
  matchesIdentifiers,
  matchesOrGroup,
  matchesQuery,
  matchesQueryFilters,
  matchesStaticMasks,
  matchesTrackingGroup,
} from './matching';
import { detachWalkedSet } from './membership';
import { getTrackingType, isTrackingModifier } from './modifiers';
import { isModifier } from './query';
import { ensureInlineQuery } from './registry';
import { readQueryEntities } from './sources';
import type { EventType, OrGroup, QueryInstance, QueryParameter, TrackingReader } from './types';

/**
 * A tracking query is a reader of stamps. Each of its tracking terms is a test of one entity
 * against a read count:
 *
 *   Added    the entity holds the trait or pair and gained it after the count
 *   Changed  the entity holds it and it was gained or written after the count
 *
 * The count is the one at which the reader last reported that entity. For an entity it has never
 * reported, it is the count the reader was created at, so what happened since is held for the
 * entity until it is reported. Entities that pass the reader's static terms when it is created
 * are the exception. They are tested against a count below every stamp once, which offers the
 * reader what they held before it existed.
 *
 * A run reads the reader's batch. A query with enter or exit subscribers also keeps, between
 * runs, the entities it would report now, so they hear of a change when it happens. A reader
 * of several additions also remembers a bounded list of ids to check on its next run.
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
  const seen: Float64Array[] = [];
  query.reader = {
    born,
    last: 0,
    seen,
    candidates: plain === null ? null : ensureInlineQuery(ctx, plain),
    first: null,
    marks: new Uint32Array(0),
    marked: 0,
    additional: null,
  };
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    const { bitmasks, pairs, type } = groups[i];
    for (let g = 0; g < bitmasks.length; g++) {
      for (let bits = bitmasks[g] ?? 0; bits !== 0; bits &= bits - 1) {
        startStamps(ctx, ctx.traitsByBit[g][31 - Math.clz32(bits & -bits)], type);
      }
    }
    for (let p = 0; pairs !== null && p < pairs.length; p++) pairs[p].stamps = [];
  }
  if (plain !== null) bindTrackingStamps(ctx, query, query.reader);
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
    for (let i = 0; i < groups.length; i++) {
      const pairs = groups[i].pairs;
      if (pairs === null) continue;
      for (let p = 0; p < pairs.length; p++) {
        if (hasFilterPair(ctx, entity, pairs[p])) writeStamp(pairs[p].stamps!, eid, born);
      }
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
 * Plain candidates already hold every required trait. Read their stamps directly for one
 * Added group or a single Changed trait. Writes to separate Changed traits can arrive without
 * touching the first trait's block, so those readers still use the general matcher.
 */
function bindTrackingStamps(ctx: WorldContext, query: QueryInstance, reader: TrackingReader) {
  if (
    query.trackingGroups.length !== 1 ||
    query.identifierFilters !== undefined ||
    query.filters !== null
  )
    return;
  const { bitmasks, logic, pairs, type } = query.trackingGroups[0];
  if (pairs !== null || logic === 'or') return;
  const masks = query.masks;
  // A trait the query also forbids can never be held, which only the whole test finds.
  for (let m = 0; m < masks.length; m += 4) {
    if (((bitmasks[masks[m]] ?? 0) & masks[m + 2]) !== 0) return;
  }
  let first: Float64Array[] | null = null;
  for (let g = 0; g < bitmasks.length; g++) {
    for (let bits = bitmasks[g] ?? 0; bits !== 0; bits &= bits - 1) {
      const instance = ctx.traitsByBit[g][31 - Math.clz32(bits & -bits)];
      const stamps = (type === 'add' ? instance.addedStamps : instance.changedStamps)!;
      if (first === null) first = stamps;
      else {
        if (type !== 'add') return;
        const additional = (reader.additional ??= {
          stamps: [],
          rows: new Uint32Array(0),
          touched: [],
          count: 0,
          cap: -1,
        });
        additional.stamps.push(stamps);
      }
    }
  }
  reader.first = first;
}

function remainingAdded(stamps: Float64Array[][], eid: number, since: number) {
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
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (group.logic === 'and' && !matchesTrackingGroup(ctx, group, entity, eid, since)) return false;
  }
  const words = getMatchWords(ctx.archetypes, eid);
  return (
    matchesStaticMasks(query.masks, ctx.entityMasks, words, eid >>> 10, (eid & 1023) << 2) &&
    (query.filters === null || matchesQueryFilters(ctx, query, entity, since))
  );
}

/** Whether the query would report the entity now. */
export function matchesTrackingQuery(ctx: WorldContext, query: QueryInstance, entity: Entity) {
  const reader = query.reader!;
  const eid = getEntityId(entity);
  const reported = readStamp(reader.seen, eid);
  return matchesTerms(ctx, query, entity, eid, reported !== 0 ? reported : reader.born);
}

/**
 * Lists come in runs of one entity page. Keep the first stamp page for the run and check
 * additional stamps only for entities that pass the first test.
 */
function testCandidates(
  ctx: WorldContext,
  query: QueryInstance,
  dense: readonly number[],
  length: number,
  into: SparseSet
) {
  const { born, seen, first, additional } = query.reader!;
  if (first === null) {
    for (let i = 0; i < length; i++) {
      const entity = dense[i] as Entity;
      const eid = getEntityId(entity);
      const reported = readStamp(seen, eid);
      if (matchesTerms(ctx, query, entity, eid, reported !== 0 ? reported : born)) into.add(entity);
    }
    return;
  }
  let pageId = -1;
  let stampPage: Float64Array | undefined;
  let seenPage: Float64Array | undefined;
  for (let i = 0; i < length; i++) {
    const entity = dense[i] as Entity;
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
    if (additional === null || remainingAdded(additional.stamps, eid, since)) into.add(entity);
  }
}

/**
 * Scan only the blocks that are new or marked since the last read. The first stamp rules out
 * unchanged entities before checking the other required additions. For a single term, reuse the
 * candidate test across entities in the same archetype unless the query needs a row filter.
 */
function scanStamps(
  ctx: WorldContext,
  reader: TrackingReader,
  first: Float64Array[],
  candidates: QueryInstance,
  into: SparseSet
) {
  const { born, last, seen, additional } = reader;
  const { byId, rows, leavingId } = ctx.archetypes;
  const byRow = candidates.rowFilter !== null;
  const marks = reader.marked === 0 ? null : reader.marks;
  let again = 0;
  // A multi-trait scan is confined to one dense table. Mark rows to preserve candidate order.
  const table = additional === null ? null : candidates.nodes![0];
  if (additional !== null && additional.rows.length * 32 < table!.entities.length) {
    additional.rows = new Uint32Array((table!.capacity + 31) >>> 5);
  }
  let firstWord = additional?.rows.length ?? 0;
  let lastWord = -1;
  let tested = -1;
  let passes = false;
  let entities: Entity[] = byId[0].entities;
  for (let p = 0; p < first.length; p++) {
    const page = first[p];
    if (page === undefined) continue;
    const seenPage = seen[p];
    const rowPage = rows[p];
    for (let block = 0; block < 64; block++) {
      // A group nothing has happened in is passed over whole.
      if ((block & 7) === 0) {
        if (marks !== null) again = (marks[(p << 1) | (block >> 5)] >>> (block & 24)) & 255;
        if (again === 0 && page[1088 + (block >> 3)] <= last) {
          block += 7;
          continue;
        }
      }
      if (page[1024 + block] <= last && ((again >>> (block & 7)) & 1) === 0) continue;
      for (let i = block << 4, end = i + 16; i < end; i++) {
        const reported = seenPage === undefined ? 0 : seenPage[i];
        const since = reported !== 0 ? reported : born;
        if (page[i] <= since) continue;
        // A destroyed entity has no row and reads as the archetype of none.
        const archetype = rowPage[i << 1];
        if (archetype === 0 || ((p << 10) | i) === leavingId) continue;
        const row = rowPage[(i << 1) + 1];
        if (additional !== null) {
          if (archetype !== table!.id || !remainingAdded(additional.stamps, (p << 10) | i, since))
            continue;
          const word = row >>> 5;
          additional.rows[word] |= 1 << (row & 31);
          if (word < firstWord) firstWord = word;
          if (word > lastWord) lastWord = word;
          continue;
        }
        if (archetype !== tested || byRow) {
          tested = archetype;
          entities = byId[archetype].entities;
          passes = matchesQuery(ctx, candidates, entities[row]);
        }
        if (passes) into.add(entities[row]);
      }
    }
  }
  if (additional !== null) addMarkedRows(table!.entities, additional.rows, firstWord, lastWord, into);
}

/**
 * A multi-trait Added reader hears when any term changes. Check just those ids against
 * their current rows and stamps. Marking the rows handles duplicate ids and preserves order.
 */
function scanTouched(
  ctx: WorldContext,
  reader: TrackingReader,
  first: Float64Array[],
  candidates: QueryInstance,
  into: SparseSet
) {
  const { seen, born } = reader;
  const { rows, leavingId } = ctx.archetypes;
  const table = candidates.nodes![0];
  const extra = reader.additional!;
  if (extra.rows.length * 32 < table.entities.length)
    extra.rows = new Uint32Array((table.capacity + 31) >>> 5);
  const { rows: marks, touched, stamps, count } = extra;
  let firstWord = marks.length;
  let lastWord = -1;
  for (let i = 0; i < count; i++) {
    const eid = touched[i];
    const p = eid >>> 10;
    const slot = eid & 1023;
    const page = first[p];
    if (page === undefined) continue;
    const since = seen[p]?.[slot] || born;
    if (page[slot] <= since) continue;
    const rowPage = rows[p];
    if (rowPage[slot << 1] !== table.id || eid === leavingId || !remainingAdded(stamps, eid, since))
      continue;
    const row = rowPage[(slot << 1) + 1];
    const word = row >>> 5;
    marks[word] |= 1 << (row & 31);
    if (word < firstWord) firstWord = word;
    if (word > lastWord) lastWord = word;
  }
  addMarkedRows(table.entities, marks, firstWord, lastWord, into);
}

function addMarkedRows(
  entities: Entity[],
  marks: Uint32Array,
  firstWord: number,
  lastWord: number,
  into: SparseSet
) {
  for (let word = firstWord; word <= lastWord; word++) {
    let bits = marks[word];
    if (bits === 0) continue;
    marks[word] = 0;
    while (bits !== 0) {
      const row = (word << 5) + 31 - Math.clz32(bits & -bits);
      into.add(entities[row]);
      bits &= bits - 1;
    }
  }
}

/**
 * Reads the reader's batch into a set. It tests the entities of a plain query made from the
 * terms every match passes, in the lists that query's archetypes already keep, or every live
 * entity when there are no such terms. Scan stamps when the blocks with something new hold
 * fewer entities than a quarter of those lists. Reporting advances each entity's read count.
 */
function readTrackingBatch(ctx: WorldContext, query: QueryInstance, into: SparseSet) {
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
    // Multiple additions follow candidate order. Only one dense table can be ordered by row alone.
    const dense = candidates.rowFilter === null && ctx.archetypes.leaving === undefined;
    let limit = 0;
    if (
      first !== null &&
      nodes !== null &&
      (reader.additional === null || (dense && nodes.length === 1))
    ) {
      for (let n = 0; n < nodes.length; n++) limit += nodes[n].entities.length;
      limit = (limit >> 6) + 1;
    }
    const extra = reader.additional;
    const useTouched = limit !== 0 && extra !== null && extra.count <= extra.cap;
    let blocks = 0;
    if (first !== null) {
      // When the scan must follow candidate order, one changed block is enough to require it.
      if (!useTouched) blocks = reader.marked + countNewBlocks(first, reader.last, limit || 1);
      if ((useTouched ? extra.count : blocks) === 0) return;
    }
    if (useTouched) {
      scanTouched(ctx, reader, first!, candidates, into);
    } else if (blocks < limit) {
      scanStamps(ctx, reader, first!, candidates, into);
    } else if (nodes !== null && dense) {
      for (let n = 0; n < nodes.length; n++) {
        const entities = nodes[n].entities;
        testCandidates(ctx, query, entities, entities.length, into);
      }
    } else {
      const { dense, length } = readQueryEntities(candidates);
      testCandidates(ctx, query, dense, length, into);
    }
    if (extra !== null) {
      // Collect up to about one id per 16 candidates. A negative cap forces a full
      // check after an ineligible run and on the first read.
      extra.count = 0;
      extra.cap = limit === 0 ? -1 : Math.min(1024, limit << 2);
    }
  }
  if (reader.marked !== 0) {
    reader.marks.fill(0);
    reader.marked = 0;
  }
  const now = ctx.reads;
  const seen = reader.seen;
  const batch = into.dense;
  for (let i = 0; i < into.length; i++) setStamp(seen, getEntityId(batch[i] as Entity), now);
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
}

/**
 * Has a reader look again at an entity with an event it has not reported, since the entity may
 * pass the other terms now. A block with a new stamp is looked at anyway.
 */
function markWaiting(reader: TrackingReader, first: Float64Array[], eid: number) {
  if (!isBlockSettled(first, eid, reader.last)) return;
  if (readStamp(first, eid) <= (readStamp(reader.seen, eid) || reader.born)) return;
  const word = eid >>> 9;
  if (word >= reader.marks.length) {
    // Two words for each page of entities, so a scan finds both of any page it reads.
    const marks = new Uint32Array(Math.max(reader.marks.length * 2, (word | 1) + 1));
    marks.set(reader.marks);
    reader.marks = marks;
  }
  const bit = 1 << ((eid >>> 4) & 31);
  if ((reader.marks[word] & bit) !== 0) return;
  reader.marks[word] |= bit;
  reader.marked++;
}

/**
 * Tells a query of an event that concerns one entity, after the event has been stamped. A reader
 * must revisit the entity's block even when a different trait completes the match.
 * An earlier addition may still be waiting to be reported. A watched query updates its set
 * and tells subscribers about entries, exits and repeated events on tracked terms.
 */
export function refreshTrackingQuery(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  tracked: boolean
) {
  const reader = query.reader!;
  const additional = reader.additional;
  const eid = getEntityId(entity);
  if (additional !== null) {
    // One extra entry signals overflow. A reader that is never consumed stays bounded.
    const count = additional.count;
    if (count <= additional.cap) {
      additional.touched[count] = eid;
      additional.count = count + 1;
    }
  }
  if (reader.first !== null) markWaiting(reader, reader.first, eid);
  if (!query.watched) return;
  if (query.inputs !== null) queueQueryRecheck(ctx, query.inputs, entity, tracked);
  else recheckQuery(query, entity, tracked);
}

/**
 * Stamps a pair event on the tracked pairs of a query that read it. A pair with a target query
 * is concerned when the target is one of its matches.
 */
export function stampTrackedPairs(
  ctx: WorldContext,
  query: QueryInstance,
  eid: number,
  traitId: number,
  target: Entity,
  type: EventType
) {
  if (type === 'remove') return;
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    const { pairs, type: read } = groups[i];
    // An Added query reads gains alone. A Changed query reads gains and writes.
    if (pairs === null || (read === 'add' && type !== 'add')) continue;
    for (let p = 0; p < pairs.length; p++) {
      const pair = pairs[p];
      if (pair.relation[$internal].trait.id !== traitId) continue;
      const matches = pair.targetQueryMatches;
      if (matches !== undefined ? matches.has(target) : pair.target === target) {
        writeStamp(pair.stamps!, eid, ctx.reads);
      }
    }
  }
}

/** Ends the tables of a trait that no tracking query reads any more. */
export function endStamps(instance: TraitInstance) {
  if (!isTracked(instance, 'add')) instance.addedStamps = null;
  if (!isTracked(instance, 'change')) instance.changedStamps = null;
}

function isTracked({ trackingQueries, generationId, bitflag }: TraitInstance, type: EventType) {
  return trackingQueries.some((query) =>
    query.trackingGroups.some(
      (group) => group.type === type && ((group.bitmasks[generationId] ?? 0) & bitflag) !== 0
    )
  );
}
