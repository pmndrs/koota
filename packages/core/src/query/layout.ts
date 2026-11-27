import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { getTablePages } from '../storage/table-pages';
import { entityIndexedStore } from '../storage/table';
import { createColumn } from '../storage/stores';
import type { TraitInstance } from '../trait/types';
import type { Store } from '../storage/types';
import type { EntitySource, ViewBinding } from '../view/types';
import type {
  QueryInstance,
  QueryLayout,
  QueryLayoutCache,
  QueryPage,
  QueryPageBuilder,
} from './types';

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
    entities: orderedEntities,
  };
}

// Each layout can serve multiple query parameter orders and selections.
const pageCaches = new WeakMap<QueryLayout, { stores: Store<any>[]; pages: QueryPage<any>[] }[]>();

export function getQueryPages(
  query: QueryInstance,
  source: EntitySource,
  binding: ViewBinding
): QueryPage<any>[] {
  const { stores } = binding;
  if (query.ctx.tables && binding.instances.some((instance) => instance.table)) {
    const dense = getTablePages(query, binding);
    if (dense) return dense;
  }
  const layout = ensureQueryLayout(query, source.dense, source.length);
  if (layout.pageCount === 0) return [];

  let cache = pageCaches.get(layout);
  if (cache) {
    for (const entry of cache) {
      if (entry.stores.length !== stores.length) continue;
      if (entry.stores.every((store, i) => store === stores[i])) return entry.pages;
    }
  } else {
    cache = [];
    pageCaches.set(layout, cache);
  }

  const pages: QueryPage<any>[] = [];
  for (let p = 0; p < layout.pageCount; p++) {
    const id = layout.pageIds[p];
    const start = layout.pageStarts[p];
    const end = start + layout.pageCounts[p];
    const pageStores = stores.map((physical, i) => {
      const instance = binding.instances[i];
      const store = instance.table ? entityIndexedStore(instance, id) : physical;
      return columnPage(store, instance, id);
    });
    pages.push({
      index: p,
      stores: pageStores as QueryPage<any>['stores'],
      indices: layout.offsets.subarray(start, end),
      entities: layout.entities.slice(start, end),
    });
  }

  cache.push({ stores: stores.slice(), pages });
  return pages;
}

/** Materialize missing columns so a later add can use the same page. */
export function columnPage(store: Store<any>, instance: TraitInstance, id: number) {
  if (Array.isArray(store)) return (store[id] ??= []);
  const schema = instance.schema as Record<string, unknown>;
  const page: Record<string, unknown[]> = {};
  for (const key in store) page[key] = store[key][id] ??= createColumn(schema[key]);
  return page;
}
