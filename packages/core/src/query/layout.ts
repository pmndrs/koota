import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { EntitySource } from '../view/types';
import type { QueryInstance, QueryLayoutCache } from './types';

/** The first of offsets that follow one another, which a walk can count through. */
function consecutiveStart(rows: Uint16Array): number {
  const start = rows[0];
  if (rows[rows.length - 1] !== start + rows.length - 1) return -1;
  for (let i = 1; i < rows.length; i++) if (rows[i] !== start + i) return -1;
  return start;
}

/**
 * A query's entities listed by the page of ids each lives in, as the offsets of their ids in the
 * page. It is made again whenever the entities change. Membership changes bump the version and a
 * tracking batch swap clears the cache.
 */
export function ensureQueryLayout(query: QueryInstance, source: EntitySource): QueryLayoutCache {
  const cache = query.layoutCache;
  if (cache !== null && cache.version === query.version) return cache;

  const { dense, length } = source;
  const offsetsByPage = new Map<number, number[]>();
  for (let i = 0; i < length; i++) {
    const eid = getEntityId(dense[i] as Entity);
    const pageId = eid >>> 10;
    let offsets = offsetsByPage.get(pageId);
    if (offsets === undefined) offsetsByPage.set(pageId, (offsets = []));
    offsets.push(eid & 1023);
  }

  const ids = Array.from(offsetsByPage.keys()).sort((a, b) => a - b);
  const pageCount = ids.length;
  const pageIds = Uint32Array.from(ids);
  const pageStarts = new Uint32Array(pageCount);
  const pageCounts = new Uint16Array(pageCount);
  const pageFirsts = new Int32Array(pageCount);
  const offsets = new Uint16Array(length);

  let start = 0;
  for (let p = 0; p < pageCount; p++) {
    const page = offsetsByPage.get(ids[p])!;
    pageStarts[p] = start;
    pageCounts[p] = page.length;
    offsets.set(page, start);
    pageFirsts[p] = consecutiveStart(offsets.subarray(start, start + page.length));
    start += page.length;
  }

  return (query.layoutCache = {
    version: query.version,
    pageCount,
    pageIds,
    pageStarts,
    pageCounts,
    pageFirsts,
    offsets,
  });
}
