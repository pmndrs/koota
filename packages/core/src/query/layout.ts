import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { findEntityRuns } from '../storage/runs';
import { getColumnPage } from '../storage/stores';
import type { EntitySource, ViewBinding } from '../view/types';
import { getTablePages, getTableRuns } from './table-layout';
import type { QueryInstance, QueryLayoutCache, QueryPage, SelectionLayout } from './types';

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

const layouts = new WeakMap<ViewBinding, SelectionLayout>();

function ensureSelectionLayout(binding: ViewBinding): SelectionLayout {
  let layout = layouts.get(binding);
  if (layout === undefined) {
    const traits = binding.traits;
    let tables = 0;
    for (let i = 0; i < traits.length; i++) if (traits[i].storage === 'table') tables++;
    layout = {
      storage: tables === 0 ? 'sparse' : tables === traits.length ? 'table' : 'mixed',
      membership: -1,
      rows: -1,
      runs: null,
      pages: null,
      stores: [],
      source: null,
    };
    layouts.set(binding, layout);
  }
  return layout;
}

export function getQueryPages(
  query: QueryInstance,
  source: EntitySource,
  binding: ViewBinding
): QueryPage<any>[] {
  const layout = ensureSelectionLayout(binding);
  if (layout.storage !== 'sparse') return getTablePages(query, binding, layout);
  const sparse = sparseLayout(query, source);
  if (layout.source === sparse && layout.pages !== null) return layout.pages;
  const pages: QueryPage<any>[] = [];
  // Every page literal lists its fields in this order, so all pages share one hidden class.
  for (let index = 0; index < sparse.pageCount; index++) {
    const id = sparse.pageIds[index];
    const first = sparse.pageStarts[index];
    const end = first + sparse.pageCounts[index];
    const rows = sparse.offsets.subarray(first, end);
    pages.push({
      index,
      start: consecutiveStart(rows),
      entities: sparse.entities.slice(first, end),
      stores: binding.instances.map((instance) => getColumnPage(instance, id)),
      indices: binding.instances.map(() => rows),
      count: end - first,
    });
  }
  layout.source = sparse;
  layout.pages = pages;
  return pages;
}

/**
 * The runs of rows holding a query's whole sequence, in the storage its selection reads. Table
 * rows come from the tables that hold the query's entities, in table order. Rows that are entity
 * ids come from stretches of consecutive ids in the query's list.
 */
export function getQueryRuns(query: QueryInstance, binding: ViewBinding): number[] | null {
  if (query.isTracking || query.rechecks) return null;
  const layout = ensureSelectionLayout(binding);
  if (layout.storage === 'table') return getTableRuns(query, binding, layout);
  if (layout.storage === 'mixed') return null;
  if (layout.membership !== query.version) {
    layout.membership = query.version;
    const { dense, length } = query.exposed;
    layout.runs = findEntityRuns(dense as Entity[], length);
  }
  return layout.runs;
}
