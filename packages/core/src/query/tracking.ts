import type { SparseSet } from '@koota/collections';
import { getMatchWords } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { isEntityAlive, isKept } from '../entity/entity-index';
import { runAtRest } from '../command/buffer';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import {
  createStamps,
  holdsTrait,
  readStamp,
  stampEvent,
  setStamp,
  touchStampBlock,
} from '../trait/membership';
import type { Stamps, TraitInstance, RemnantLog } from '../trait/types';
import type { WorldContext } from '../world/types';
import { queueQueryRecheck, recheckQuery } from './updates';
import {
  hasFilterPair,
  matchesAllTrackers,
  matchesIdentifiers,
  matchesQuery,
  matchesQueryFilters,
  matchesStaticMasks,
} from './matching';
import { detachWalkedSet, exposeQuerySet } from './membership';
import { getTrackingType, isTrackingModifier } from './modifiers';
import { isModifier } from './query';
import { dropQuery, ensureInlineQuery } from './registry';
import { readQueryEntities } from './sources';
import type { EventType, QueryInstance, QueryParameter, TrackingReader } from './types';

/**
 * A tracking query is a reader of stamps. Each of its tracking terms is a test of one entity
 * against a read count:
 *
 *   Added    the entity holds the trait or pair and gained it after the count
 *   Changed  the entity holds it and it was gained or written after the count
 *   Removed  the entity does not hold it and lost it after the count
 *
 * The count is the one at which the reader last reported that entity. For an entity it has never
 * reported, it is the count the reader was created at, so what happened since is held for the
 * entity until it is reported. Entities that pass the reader's static terms when it is created
 * are the exception. They are tested against a count below every stamp once, which offers the
 * reader what they held before it existed. What an entity lost before then is not offered.
 *
 * A run reads the reader's batch. A query with enter or exit subscribers also keeps, between
 * runs, the entities it would report now, so they hear of a change when it happens. A query
 * nobody listens to keeps nothing, and an event costs it only the stamp.
 */

/**
 * Makes a new tracking query a reader. Its tracked pairs start their stamps here, with the pairs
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
    done: 0,
    seen,
    candidates: plain === null ? null : ensureInlineQuery(ctx, plain),
    only: findOnlyTerm(ctx, query, plain),
    log: findRemnantLog(ctx, query),
    ending: false,
  };
  const groups = query.trackingGroups;
  // Added and Changed offer what entities held before the reader existed. Removed offers nothing.
  let offers = false;
  for (let i = 0; i < groups.length; i++) {
    const pairs = groups[i].pairs;
    for (let p = 0; pairs !== null && p < pairs.length; p++) pairs[p].stamps = createStamps();
    if (groups[i].type !== 'remove' && !groups[i].remnant) offers = true;
  }
  for (let c = 0; c < count; c++) {
    const entity = candidates[c];
    if (query.identifierFilters !== undefined && !matchesQuery(ctx, query, entity)) continue;
    const eid = getEntityId(entity);
    const words = getMatchWords(ctx.archetypes, eid);
    if (!matchesStaticMasks(query.masks, ctx.entityMasks, words, eid >>> 10, (eid & 1023) << 2)) {
      continue;
    }
    // Any stamp is at least one, so this offers the entity's whole history at the first run.
    if (offers) setStamp(seen, eid, 0.5);
    for (let i = 0; i < groups.length; i++) {
      const { pairs, type } = groups[i];
      if (pairs === null || type === 'remove') continue;
      for (let p = 0; p < pairs.length; p++) {
        if (hasFilterPair(ctx, entity, pairs[p])) stampEvent(ctx, pairs[p].stamps!, eid, 'add');
      }
    }
  }
  // Creating a reader counts as a read, so what happens next is later than what it was offered.
  ctx.reads = born + 1;
}

/**
 * The plain terms every entity of a batch passes. An Added or Changed modifier means the entity
 * holds what it names. A Removed modifier and an Or with tracked alternatives say nothing an
 * ordinary query can test, so they are left to the stamps. Null when nothing is left.
 */
function findCandidateTerms(params: QueryParameter[]): QueryParameter[] | null {
  const plain: QueryParameter[] = [];
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (!isModifier(param)) {
      plain.push(param);
      continue;
    }
    const type = getTrackingType(param);
    // A Removed term says nothing a plain query can test. A reader of remnants finds its entities
    // in the remnant's log instead.
    if (type === 'remove') continue;
    if (type !== null) {
      plain.push(...param.traits);
      if (param.pairs !== null) plain.push(...param.pairs);
    } else if (param.modifiers === null || !param.modifiers.some(isTrackingModifier)) {
      plain.push(param);
    }
  }
  return plain.length === 0 ? null : plain;
}

/**
 * The stamps that alone decide a candidate, for the common reader: one Added or Changed trait
 * beside plain terms. Its candidates pass everything else already. Null for any other reader.
 */
function findOnlyTerm(
  ctx: WorldContext,
  query: QueryInstance,
  plain: QueryParameter[] | null
): Float64Array[] | null {
  const groups = query.trackingGroups;
  if (
    plain === null ||
    groups.length !== 1 ||
    query.identifierFilters !== undefined ||
    query.filters !== null
  ) {
    return null;
  }
  const { bitmasks, logic, pairs, type } = groups[0];
  // Inside an Or the trait is not among the plain terms, so a candidate may not hold it.
  if (pairs !== null || type === 'remove' || logic === 'or') return null;
  let instance: TraitInstance | undefined;
  for (let g = 0; g < bitmasks.length; g++) {
    const bits = bitmasks[g] ?? 0;
    if (bits === 0) continue;
    if (instance !== undefined || (bits & (bits - 1)) !== 0) return null;
    instance = ctx.traitsByBit[g][31 - Math.clz32(bits)];
  }
  if (instance === undefined) return null;
  // A trait the query also forbids can never be held, which only the whole test finds.
  const masks = query.masks;
  for (let m = 0; m < masks.length; m += 4) {
    if (masks[m] === instance.generationId && (masks[m + 2] & instance.bitflag) !== 0) return null;
  }
  return type === 'add' ? instance.stamps!.added : instance.stamps!.changed;
}

/** The log of a remnant the reader requires, or null when every remnant it reads is optional. */
function findRemnantLog(ctx: WorldContext, query: QueryInstance): RemnantLog | null {
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    const { bitmasks, logic, remnant } = groups[i];
    if (!remnant || logic !== 'and') continue;
    for (let g = 0; g < bitmasks.length; g++) {
      const bits = bitmasks[g] ?? 0;
      if (bits !== 0) return ctx.traitsByBit[g][31 - Math.clz32(bits & -bits)].remnantLog;
    }
  }
  return null;
}

/**
 * Adds to a set the entities of a remnant's log the reader would report now. An entry whose
 * entity has since been destroyed and released has a stale handle and is passed over. A reader
 * with nothing to test beyond the remnant and its plain traits reads the remnant's stamp, its bit
 * and the static masks. Any other runs the whole test.
 */
function testRemnantLog(ctx: WorldContext, query: QueryInstance, log: RemnantLog, into: SparseSet) {
  const { born, seen } = query.reader!;
  const { entities } = log;
  const index = ctx.entityIndex;
  const remnant = readsOneRemnant(query) ? query.remnants![0] : null;
  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (!isEntityAlive(index, entity) && !isKept(index, entity)) continue;
    const eid = getEntityId(entity);
    const reported = readStamp(seen, eid);
    const since = reported > born ? reported : born;
    if (remnant === null) {
      if (matchesTerms(ctx, query, entity, eid, since)) into.add(entity);
      continue;
    }
    if (readStamp(remnant.stamps!.added, eid) <= since || !holdsTrait(ctx, eid, remnant)) continue;
    const words = getMatchWords(ctx.archetypes, eid);
    if (matchesStaticMasks(query.masks, ctx.entityMasks, words, eid >>> 10, (eid & 1023) << 2)) {
      into.add(entity);
    }
  }
}

/** Adds the destroyed entities a reader would report, from the logs of the remnants it reads. */
function testKeptEntities(ctx: WorldContext, query: QueryInstance, into: SparseSet) {
  const { born, seen } = query.reader!;
  const index = ctx.entityIndex;
  const remnants = query.remnants!;
  for (let r = 0; r < remnants.length; r++) {
    const entities = remnants[r].remnantLog!.entities;
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (!isKept(index, entity)) continue;
      const eid = getEntityId(entity);
      const reported = readStamp(seen, eid);
      if (matchesTerms(ctx, query, entity, eid, reported > born ? reported : born)) into.add(entity);
    }
  }
}

/** Whether a reader tests nothing beyond one remnant and its plain traits. */
function readsOneRemnant(query: QueryInstance): boolean {
  return (
    query.remnants!.length === 1 &&
    query.trackingGroups.length === 1 &&
    query.filters === null &&
    query.identifierFilters === undefined
  );
}

/**
 * Whether a reader of remnants would report an entity that dies in an archetype, as far as the
 * archetype can say: 0 when it never would, 2 when it will and 1 when the entity decides. The
 * entity decides what it holds by entity id, a filter and a tracking term on anything but a
 * remnant. It also decides a remnant it held before it died, which the reader may have reported
 * already or may hold in a batch it has not finished.
 */
export function testDyingArchetype(
  ctx: WorldContext,
  query: QueryInstance,
  archetype: Archetype
): number {
  let sure = query.filters === null && query.identifierFilters === undefined;
  const { id, words } = archetype;
  const groups = query.trackingGroups;
  let hasOr = false;
  let anyOr = false;
  let fails = false;
  for (let i = 0; i < groups.length; i++) {
    const { bitmasks, logic, remnant } = groups[i];
    let all = true;
    let any = !remnant;
    if (!remnant) sure = false;
    for (let g = 0; remnant && g < bitmasks.length; g++) {
      for (let bits = bitmasks[g] ?? 0; bits !== 0; bits &= bits - 1) {
        const instance = ctx.traitsByBit[g][31 - Math.clz32(bits & -bits)];
        const source = instance.remnantLog!.source;
        if (!instance.splits || instance.inArchetype[id] === true) return 1;
        // An entity that holds the trait in its row gains the remnant as it dies.
        if (!source.splits) sure = false;
        else if (source.inArchetype[id] !== true) all = false;
        if (!source.splits || source.inArchetype[id] === true) any = true;
      }
    }
    if (logic === 'or') {
      hasOr = true;
      if (any) anyOr = true;
    } else if (!all) fails = true;
  }
  if (fails || (hasOr && !anyOr && !query.filters?.tracking)) return 0;
  const masks = query.masks;
  hasOr = false;
  anyOr = false;
  for (let i = 0; i < masks.length; i += 4) {
    const generation = masks[i];
    const word = generation < words.length ? words[generation] : 0;
    const or = masks[i + 3];
    const byId = findIdBits(ctx, generation, masks[i + 1] | masks[i + 2] | or);
    if (byId !== 0) sure = false;
    if ((masks[i + 2] & ~byId & word) !== 0 || (masks[i + 1] & ~byId & ~word) !== 0) return 0;
    if (or !== 0) {
      hasOr = true;
      if ((or & (word | byId)) !== 0) anyOr = true;
    }
  }
  if (hasOr && !anyOr) return 0;
  return sure ? 2 : 1;
}

/**
 * Whether a reader would report an entity that is about to die, read while it still holds what
 * it dies with, for an archetype that could not say: 0 when it never would, 2 when it will and 1
 * when that is only known once the entity is kept.
 */
export function testDyingEntity(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  eid: number,
  words: number[]
): number {
  if (!readsOneRemnant(query)) return 1;
  const remnant = query.remnants![0];
  if (holdsTrait(ctx, eid, remnant.remnantLog!.source)) {
    const held = matchesStaticMasks(
      query.masks,
      ctx.entityMasks,
      words,
      eid >>> 10,
      (eid & 1023) << 2
    );
    return held ? 2 : 0;
  }
  if (!holdsTrait(ctx, eid, remnant)) return 0;
  const stamp = readStamp(remnant.stamps!.added, eid);
  return awaitsRemnant(ctx, query, entity, eid, stamp, false) ? 2 : 0;
}

/** The bits of one mask generation whose traits are stored by entity id. */
function findIdBits(ctx: WorldContext, generation: number, bits: number): number {
  const traits = ctx.traitsByBit[generation];
  let found = 0;
  for (let rest = bits; rest !== 0; rest &= rest - 1) {
    const low = rest & -rest;
    if (!traits[31 - Math.clz32(low)].splits) found |= low;
  }
  return found;
}

/** Whether one tracking term holds, given whether the entity holds what the term names. */
function matchesTerm(
  stamps: Stamps | null,
  holds: boolean,
  eid: number,
  type: EventType,
  since: number
): boolean {
  if (stamps === null) return false;
  if (type === 'remove') return !holds && readStamp(stamps.lost, eid) > since;
  return holds && readStamp(type === 'add' ? stamps.added : stamps.changed, eid) > since;
}

/**
 * Whether every term of the query holds for an entity against a count. Each and group holds in
 * full. When there are or groups, one of them holds in part or a plain alternative does.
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
  // What an entity lost before the reader existed is never offered to it.
  const born = query.reader!.born;
  const lostSince = since < born ? born : since;
  let hasOr = false;
  let anyOr = false;
  for (let i = 0; i < groups.length; i++) {
    const { bitmasks, logic, pairs, type, remnant } = groups[i];
    const count = type === 'remove' || remnant ? lostSince : since;
    let all = true;
    let any = false;
    for (let p = 0; pairs !== null && p < pairs.length; p++) {
      const holds = hasFilterPair(ctx, entity, pairs[p]);
      if (matchesTerm(pairs[p].stamps, holds, eid, type, count)) any = true;
      else all = false;
    }
    for (let g = 0; pairs === null && g < bitmasks.length; g++) {
      for (let bits = bitmasks[g] ?? 0; bits !== 0; bits &= bits - 1) {
        const instance = ctx.traitsByBit[g][31 - Math.clz32(bits & -bits)];
        const holds = holdsTrait(ctx, eid, instance);
        if (matchesTerm(instance.stamps, holds, eid, type, count)) any = true;
        else all = false;
      }
    }
    if (logic === 'or') {
      hasOr = true;
      if (any) anyOr = true;
    } else if (!all) return false;
  }
  if (hasOr && !anyOr && !query.filters?.tracking) return false;
  const words = getMatchWords(ctx.archetypes, eid);
  return (
    matchesStaticMasks(query.masks, ctx.entityMasks, words, eid >>> 10, (eid & 1023) << 2) &&
    (query.filters === null || matchesQueryFilters(ctx, query, entity, anyOr))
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
 * Adds to a set the entities of a list the reader would report now. When one page table of
 * stamps decides, it is read for the page an entity is on, which is looked up only when the page
 * changes, since a list comes in runs of one entity page.
 */
function testCandidates(
  ctx: WorldContext,
  query: QueryInstance,
  dense: readonly number[],
  length: number,
  into: SparseSet
) {
  const { born, seen, only } = query.reader!;
  if (only === null) {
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
      stampPage = only[pageId];
      seenPage = seen[pageId];
    }
    if (stampPage === undefined) continue;
    const reported = seenPage === undefined ? 0 : seenPage[eid & 1023];
    if (stampPage[eid & 1023] > (reported !== 0 ? reported : born)) into.add(entity);
  }
}

/** How many blocks of a page table have a stamp later than a count, counted up to a limit. */
function countNewBlocks(pages: Float64Array[], since: number, limit: number): number {
  let count = 0;
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p];
    if (page === undefined) continue;
    for (let group = 0; group < 8; group++) {
      if (page[1088 + group] <= since) continue;
      for (let block = group << 3, end = block + 8; block < end; block++) {
        if (page[1024 + block] > since && ++count === limit) return count;
      }
    }
  }
  return count;
}

/**
 * Reads the batch of a reader one page table of stamps decides, from the stamps themselves.
 * Only the blocks with a stamp later than the reader's last run are read. In them, an entity
 * with a stamp to report is reported when it is one of the candidates. Whether it is depends on
 * its archetype alone unless the candidates are tested row by row, so the answer for one
 * archetype is kept while the entities that follow share it.
 */
function scanStamps(
  ctx: WorldContext,
  reader: TrackingReader,
  only: Float64Array[],
  candidates: QueryInstance,
  into: SparseSet
) {
  const { born, last, seen } = reader;
  const { byId, rows, leavingId } = ctx.archetypes;
  const byRow = candidates.rowFilter !== null;
  let tested = -1;
  let passes = false;
  let entities: Entity[] = byId[0].entities;
  for (let p = 0; p < only.length; p++) {
    const page = only[p];
    if (page === undefined) continue;
    const seenPage = seen[p];
    const rowPage = rows[p];
    for (let block = 0; block < 64; block++) {
      // A group nothing has happened in is passed over whole.
      if ((block & 7) === 0 && page[1088 + (block >> 3)] <= last) {
        block += 7;
        continue;
      }
      if (page[1024 + block] <= last) continue;
      for (let i = block << 4, end = i + 16; i < end; i++) {
        const reported = seenPage === undefined ? 0 : seenPage[i];
        if (page[i] <= (reported !== 0 ? reported : born)) continue;
        // A destroyed entity has no row and reads as the archetype of none.
        const archetype = rowPage[i << 1];
        if (archetype === 0 || ((p << 10) | i) === leavingId) continue;
        const row = rowPage[(i << 1) + 1];
        if (archetype !== tested || byRow) {
          tested = archetype;
          entities = byId[archetype].entities;
          passes = matchesQuery(ctx, candidates, entities[row]);
        }
        if (passes) into.add(entities[row]);
      }
    }
  }
}

/**
 * Reads the reader's batch into a set. It tests the entities of a plain query made from the
 * terms every match passes, in the lists that query's archetypes already keep, or every live
 * entity when there are no such terms. A reader one page table of stamps decides reads the
 * stamps instead when the blocks with something new hold fewer entities than a quarter of
 * those lists. Reporting an entity moves the count it is tested against, and the run counts as a read.
 */
function readTrackingBatch(ctx: WorldContext, query: QueryInstance, into: SparseSet) {
  const reader = query.reader!;
  // A new run replaces the batch of the last, which the reader is then done with. What every
  // reader is done with is let go before this run reads more.
  if (query.remnants !== null) {
    reader.done = reader.last;
    ctx.releaseRemnants(ctx, query.remnants);
  }
  let candidates = reader.candidates;
  if (reader.log !== null) testRemnantLog(ctx, query, reader.log, into);
  else if (candidates === null) {
    testCandidates(ctx, query, ctx.entityIndex.dense, ctx.entityIndex.aliveCount, into);
  } else {
    // A query that names a target is dropped when the target dies, and made again on demand.
    if (candidates.dropped) {
      candidates = reader.candidates = ensureInlineQuery(ctx, findCandidateTerms(query.parameters)!);
    }
    const nodes = candidates.nodes;
    const only = reader.only;
    let limit = 0;
    if (only !== null && nodes !== null) {
      for (let n = 0; n < nodes.length; n++) limit += nodes[n].entities.length;
      limit = (limit >> 6) + 1;
    }
    if (limit !== 0 && countNewBlocks(only!, reader.last, limit) < limit) {
      scanStamps(ctx, reader, only!, candidates, into);
    } else if (
      nodes !== null &&
      candidates.rowFilter === null &&
      ctx.archetypes.leaving === undefined
    ) {
      for (let n = 0; n < nodes.length; n++) {
        const entities = nodes[n].entities;
        testCandidates(ctx, query, entities, entities.length, into);
      }
    } else {
      const { dense, length } = readQueryEntities(candidates);
      testCandidates(ctx, query, dense, length, into);
    }
  }
  // The lists hold the living. A reader that requires no one remnant, as under Or, finds its
  // destroyed entities in the logs.
  if (reader.log === null && query.remnants !== null) testKeptEntities(ctx, query, into);
  const now = ctx.reads;
  const seen = reader.seen;
  const batch = into.dense;
  for (let i = 0; i < into.length; i++) setStamp(seen, getEntityId(batch[i] as Entity), now);
  reader.last = now;
  ctx.reads = now + 1;
}

/**
 * Exposes the batch of a run in the set the previous run exposed, and starts collecting for the
 * subscribers again. A run nested inside a walk of the batch keeps it as it is.
 */
export function consumeTrackingBatch(query: QueryInstance) {
  if (query.iterating !== 0) return;
  // Dropped first, the query keeps the batch this run reads and nothing else.
  if (query.reader!.ending) dropQuery(query.ctx, query);
  if (query.readers !== 0) detachWalkedSet(query);
  const exposed = query.entities;
  const next = query.exposed;
  next.clear();
  query.entities = next;
  exposeQuerySet(query, exposed);
  exposed.clear();
  readTrackingBatch(query.ctx, query, exposed);
}

/**
 * Tells a query of an event that concerns one entity, after the event has been stamped. A reader
 * of one page table looks at the entity again at its next run, since the entity may now pass
 * its other terms with a stamp still to report. A watched query brings the set it keeps up to
 * date, and its subscribers hear of the entity entering or leaving. An event one of its tracking
 * terms reads is reported again for an entity it already holds. Any other change is not.
 */
export function refreshTrackingQuery(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  tracked: boolean
) {
  const only = query.reader!.only;
  if (only !== null) touchStampBlock(only, getEntityId(entity), ctx.reads);
  if (!query.watched) return;
  if (query.inputs !== null) queueQueryRecheck(ctx, query.inputs, entity, tracked);
  else recheckQuery(query, entity, tracked);
}

/**
 * Stamps a pair event on the tracked pairs of a query it concerns. A pair with a target query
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
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    const pairs = groups[i].pairs;
    if (pairs === null) continue;
    for (let p = 0; p < pairs.length; p++) {
      const pair = pairs[p];
      if (pair.relation[$internal].trait.id !== traitId) continue;
      const matches = pair.targetQueryMatches;
      if (matches !== undefined ? matches.has(target) : pair.target === target) {
        stampEvent(ctx, pair.stamps!, eid, type);
      }
    }
  }
}

/** Forgets what a destroyed entity lost among the pairs a query tracks. */
export function clearTrackedPairs(query: QueryInstance, eid: number) {
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    const pairs = groups[i].pairs;
    if (pairs === null) continue;
    for (let p = 0; p < pairs.length; p++) {
      const page = pairs[p].stamps!.lost[eid >>> 10];
      if (page !== undefined) page[eid & 1023] = 0;
    }
  }
}

/** A Changed query anywhere in the world reads the writes a walk makes to the trait. */
export function hasChangedQuery(instance: TraitInstance) {
  const { trackingQueries, generationId, bitflag } = instance;
  for (let i = 0; i < trackingQueries.length; i++) {
    const groups = trackingQueries[i].trackingGroups;
    for (let g = 0; g < groups.length; g++) {
      const { bitmasks, type } = groups[g];
      if (type === 'change' && ((bitmasks[generationId] ?? 0) & bitflag) !== 0) return true;
    }
  }
  return false;
}

/**
 * A run hands out a batch whose values are read after it. They stay readable until the walk that
 * reads them ends or the reader runs again, whatever changes in between. The reader is done with
 * the batch then, and what every reader is done with is let go. Inside a scope that waits for
 * the world to be at rest.
 *
 * The walk has read the batch, so its views are empty from here on and never hand out a value
 * that was let go. A walk nested in another of the same batch leaves all of this to the outer one.
 */
export function finishRemnantRead(ctx: WorldContext, query: QueryInstance) {
  if (query.iterating !== 0) return;
  query.exposed.clear();
  if (query.readers !== 0) detachWalkedSet(query);
  query.version++;
  if (ctx.deferDepth === 0) {
    const reader = query.reader!;
    reader.done = reader.last;
    ctx.releaseRemnants(ctx, query.remnants!);
  } else {
    if (!ctx.remnantReads.includes(query)) ctx.remnantReads.push(query);
    runAtRest(ctx, settleRemnantReads);
  }
}

/** Runs when the world is at rest, for the readers whose walks ended inside a scope. */
export function settleRemnantReads(ctx: WorldContext) {
  const reads = ctx.remnantReads;
  let done: TraitInstance[] | undefined;
  for (let i = 0; i < reads.length; i++) {
    const query = reads[i];
    // A reader dropped since has no remnants left to let go.
    if (query.remnants === null || query.reader === null) continue;
    query.reader.done = query.reader.last;
    const remnants = query.remnants;
    for (let s = 0; s < remnants.length; s++) {
      if (!(done ??= []).includes(remnants[s])) done.push(remnants[s]);
    }
  }
  reads.length = 0;
  if (done !== undefined) ctx.releaseRemnants(ctx, done);
}

/**
 * Whether a reader still waits on an entity that gained a remnant at the count. A reader made
 * since never does. One that reported the entity since waits until it is done with that batch.
 * One that has not waits while the entity lives, since a living entity may come to match the rest
 * of its query. A destroyed entity no longer changes, so the reader waits only when it would
 * report the entity now.
 */
export function awaitsRemnant(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  eid: number,
  stamp: number,
  alive: boolean
): boolean {
  const { born, done, seen } = query.reader!;
  if (born >= stamp) return false;
  const reported = readStamp(seen, eid);
  if (reported >= stamp) return reported > done;
  if (alive) return true;
  if (!readsOneRemnant(query)) {
    return matchesTerms(ctx, query, entity, eid, reported > born ? reported : born);
  }
  // The entity holds the one remnant, gained since the reader last reported it.
  const words = getMatchWords(ctx.archetypes, eid);
  return matchesStaticMasks(query.masks, ctx.entityMasks, words, eid >>> 10, (eid & 1023) << 2);
}
