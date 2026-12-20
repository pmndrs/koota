import { $identifier, isIdentifierPair } from '../identifier/identifier';
import type { Identifier } from '../identifier/types';
import { $internal } from '../internal';
import { Not, Or } from '../query/modifiers';
import { isModifier } from '../query/query';
import { ensureInlineQuery } from '../query/registry';
import type { QueryParameter } from '../query/types';
import { $relation, isRelationPair } from '../relation/relation';
import type { Relation } from '../relation/types';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { SavedPages, SavedTerm, SavedTracking } from './types';

/** What a load needs to find definitions by name and a save to name them. */
export type TrackingNames = {
  /** A trait's saved name. */
  names: Map<Trait, string>;
  /** A tracking modifier's saved name by the type its modifiers carry. */
  trackers: Map<string, string>;
};

function savePages(pages: Float64Array[]): SavedPages {
  const saved: SavedPages = [];
  for (let i = 0; i < pages.length; i++)
    saved.push(pages[i] === undefined ? null : Array.from(pages[i]));
  return saved;
}

/** Writes saved pages into a table other code already holds, so its readers keep reading it. */
function loadPages(saved: SavedPages, into: Float64Array[]) {
  into.length = 0;
  for (let i = 0; i < saved.length; i++) {
    const page = saved[i];
    if (page !== null) into[i] = Float64Array.from(page);
  }
}

/**
 * A query term by the names of its definitions, or null for a term a save cannot name, such as
 * a value test, whose predicate is a function.
 */
function describeTerm(term: unknown, { names, trackers }: TrackingNames): SavedTerm | null {
  if (isModifier(term)) {
    const kind = term.type === 'not' || term.type === 'or' ? term.type : trackers.get(term.type);
    if (kind === undefined) return null;
    const inputs = [...term.traits, ...(term.pairs ?? []), ...(term.modifiers ?? [])];
    const of: SavedTerm[] = [];
    for (const input of inputs) {
      const described = describeTerm(input, { names, trackers });
      if (described === null) return null;
      of.push(described);
    }
    return { m: kind, of };
  }
  if (isRelationPair(term)) {
    const name = names.get(term.relation[$internal].trait);
    if (name === undefined || term.target === undefined) return null;
    return { r: name, to: term.target };
  }
  if (isIdentifierPair(term)) {
    const name = names.get(term.identifier[$internal].trait);
    return name === undefined ? null : { k: name, key: term.target };
  }
  if (typeof term !== 'function') return null;
  const trait =
    $relation in term || $identifier in term
      ? (term as unknown as Relation<Trait> | Identifier)[$internal].trait
      : (term as Trait);
  const name = names.get(trait);
  return name === undefined ? null : { t: name };
}

function buildTerm(
  term: SavedTerm,
  traits: Map<string, Trait>,
  trackers: Map<string, (...inputs: any[]) => QueryParameter>
): QueryParameter {
  if ('t' in term) return traits.get(term.t)!;
  if ('r' in term) return traits.get(term.r)![$internal].relation!(term.to as never);
  if ('k' in term) return traits.get(term.k)![$internal].identifier!(term.key);
  const inputs = term.of.map((input) => buildTerm(input, traits, trackers));
  if (term.m === 'not') return Not(...(inputs as never[]));
  if (term.m === 'or') return Or(...(inputs as never[]));
  return trackers.get(term.m)!(...inputs);
}

/**
 * Saves what the world's tracking queries have yet to report. A tracking read is a write to the
 * world: it moves the count the next read starts from. So a reader is part of what a world holds,
 * kept under the names of the terms of its query.
 */
export function saveTracking(
  ctx: WorldContext,
  places: Map<TraitInstance, number>,
  naming: TrackingNames
): SavedTracking {
  const stamps: SavedTracking['stamps'] = [];
  for (const [instance, place] of places) {
    const { addedStamps, changedStamps } = instance;
    if (addedStamps === null && changedStamps === null) continue;
    stamps.push({
      trait: place,
      added: addedStamps === null ? null : savePages(addedStamps),
      changed: changedStamps === null ? null : savePages(changedStamps),
    });
  }
  const readers: SavedTracking['readers'] = [];
  for (const query of ctx.queriesHashMap.values()) {
    const reader = query.reader;
    if (reader === null) continue;
    const terms: SavedTerm[] = [];
    for (const parameter of query.parameters) {
      // A term that only selects what a walk is handed is no part of what the query matches.
      if (isModifier(parameter) && /^(self|index|row)$/.test(parameter.type)) continue;
      const term = describeTerm(parameter, naming);
      if (term === null) break;
      terms.push(term);
    }
    if (terms.length === 0) continue;
    readers.push({
      terms,
      born: reader.born,
      last: reader.last,
      seen: savePages(reader.seen),
      pairs: query.trackingGroups.map((group) =>
        (group.pairs ?? []).map((pair) => savePages(pair.stamps ?? []))
      ),
      touched:
        reader.additional === null
          ? null
          : {
              ids: reader.additional.touched.slice(0, reader.additional.count),
              count: reader.additional.count,
              cap: reader.additional.cap,
            },
    });
  }
  return { reads: ctx.reads, stamps, readers };
}

/**
 * Makes each saved tracking query again and gives it the reader it had, then the stamps the
 * readers read. The queries exist from the load on, so what happens before the app next asks
 * for one is recorded for it.
 */
export function loadTracking(
  ctx: WorldContext,
  saved: SavedTracking,
  instances: TraitInstance[],
  traits: Map<string, Trait>,
  trackers: Map<string, (...inputs: any[]) => QueryParameter>
) {
  for (const { terms, born, last, seen, pairs, touched } of saved.readers) {
    const query = ensureInlineQuery(
      ctx,
      terms.map((term) => buildTerm(term, traits, trackers))
    );
    const reader = query.reader!;
    reader.born = born;
    reader.last = last;
    loadPages(seen, reader.seen);
    for (let g = 0; g < pairs.length; g++) {
      const group = query.trackingGroups[g].pairs ?? [];
      for (let p = 0; p < pairs[g].length; p++) loadPages(pairs[g][p], (group[p].stamps ??= []));
    }
    if (touched !== null && reader.additional !== null) {
      for (let i = 0; i < touched.ids.length; i++) reader.additional.touched[i] = touched.ids[i];
      reader.additional.count = touched.count;
      reader.additional.cap = touched.cap;
    }
  }
  for (const { trait: place, added, changed } of saved.stamps) {
    const instance = instances[place];
    if (added !== null && instance.addedStamps !== null) loadPages(added, instance.addedStamps);
    if (changed !== null && instance.changedStamps !== null)
      loadPages(changed, instance.changedStamps);
  }
  ctx.reads = saved.reads;
}
