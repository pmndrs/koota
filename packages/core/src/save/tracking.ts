import { ensureInlineQuery } from '../query/registry';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { SavedPages, SavedTracking } from './types';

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
 * Saves what the world's tracking queries have yet to report. A tracking read is a write to the
 * world: it moves the count the next read starts from. So a reader is part of what a world holds,
 * kept with the terms of its query.
 */
export function saveTracking(ctx: WorldContext, places: Map<TraitInstance, number>): SavedTracking {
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
    readers.push({
      parameters: query.parameters,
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
export function loadTracking(ctx: WorldContext, saved: SavedTracking, instances: TraitInstance[]) {
  for (const { parameters, born, last, seen, pairs, touched } of saved.readers) {
    const query = ensureInlineQuery(ctx, parameters);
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
