import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { getTablePages } from '../storage/table-pages';
import { createColumn } from '../storage/stores';
import type { TraitInstance } from '../trait/types';
import type { EntitySource, ViewBinding } from '../view/types';
import type { QueryInstance, QueryLayoutCache, QueryPage } from './types';

/** Consecutive offsets let the caller use a counted loop over every column. */
export function consecutiveStart(rows: Uint16Array): number | undefined {
  const start = rows[0];
  if (rows[rows.length - 1] !== start + rows.length - 1) return;
  for (let i = 1; i < rows.length; i++) if (rows[i] !== start + i) return;
  return start;
}

function sparseLayout(query: QueryInstance, source: EntitySource): QueryLayoutCache {
  if (query.layoutCache?.version === query.version) return query.layoutCache;
  const { dense, length } = source;
  const cursors = new Uint32Array(query.ctx.pageLimit);
  const ids: number[] = [];
  for (let i = 0; i < length; i++) {
    const id = getEntityId(dense[i] as Entity) >>> 10;
    if (cursors[id]++ === 0) ids.push(id);
  }

  // Count first so every entity can be written straight into its final page segment.
  ids.sort((a, b) => a - b);
  const pageIds = Uint32Array.from(ids);
  const pageStarts = new Uint32Array(ids.length);
  const pageCounts = new Uint16Array(ids.length);
  let start = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    pageCounts[i] = cursors[id];
    cursors[id] = pageStarts[i] = start;
    start += pageCounts[i];
  }
  const offsets = new Uint16Array(length);
  const entities = new Array<Entity>(length);
  for (let i = 0; i < length; i++) {
    const entity = dense[i] as Entity;
    const eid = getEntityId(entity);
    const at = cursors[eid >>> 10]++;
    offsets[at] = eid & 1023;
    entities[at] = entity;
  }
  return (query.layoutCache = {
    version: query.version,
    pageCount: ids.length,
    pageIds,
    pageStarts,
    pageCounts,
    pageFirsts,
    offsets,
    entities,
  });
}

const sparsePages = new WeakMap<ViewBinding, { layout: QueryLayoutCache; pages: QueryPage<any>[] }>();

export function getQueryPages(
  query: QueryInstance,
  source: EntitySource,
  binding: ViewBinding
): QueryPage<any>[] {
  if (query.ctx.tables && binding.instances.some((instance) => instance.table)) {
    return getTablePages(query, binding);
  }
  const layout = sparseLayout(query, source);
  const cached = sparsePages.get(binding);
  if (cached?.layout === layout) return cached.pages;
  const pages: QueryPage<any>[] = [];
  for (let index = 0; index < layout.pageCount; index++) {
    const id = layout.pageIds[index];
    const first = layout.pageStarts[index];
    const end = first + layout.pageCounts[index];
    const rows = layout.offsets.subarray(first, end);
    pages.push({
      index,
      start: consecutiveStart(rows),
      entities: layout.entities.slice(first, end),
      stores: binding.instances.map((instance) => columnPage(instance, id)),
      indices: binding.instances.map(() => rows),
    });
  }
  sparsePages.set(binding, { layout, pages });
  return pages;
}

/** Materialize missing columns so a later add can use the same page. */
export function columnPage(instance: TraitInstance, id: number) {
  const store = instance.store;
  if (Array.isArray(store)) return (store[id] ??= []);
  const schema = instance.schema as Record<string, unknown>;
  const page: Record<string, unknown[]> = {};
  for (const key in store) page[key] = store[key][id] ??= createColumn(schema[key]);
  return page;
}
