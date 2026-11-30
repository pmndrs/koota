import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { findEntityRuns } from '../storage/runs';
import { getColumnPage } from '../storage/stores';
import type { IterationBuffers, ViewBinding } from '../view/types';
import { appendArchetypeLists } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { gatherQuery, readQueryEntities, requiresTrait, stampMembership } from './sources';
import { getTablePages, layoutQueryTables, readsRows } from './table-layout';
import type { QueryInstance, QueryLayoutCache, QueryPage, SelectionLayout } from './types';

/** Consecutive offsets let the caller use a counted loop over every column. */
export function consecutiveStart(rows: Uint16Array | Uint32Array): number | undefined {
  const start = rows[0];
  if (rows[rows.length - 1] !== start + rows.length - 1) return;
  for (let i = 1; i < rows.length; i++) if (rows[i] !== start + i) return;
  return start;
}

/**
 * The lists that together hold a query's entities, and how much of each is in use. The entity
 * lists of its archetypes serve a query whose rows are all matches. Any other has one sequence.
 */
export function collectLists(query: QueryInstance, lists: (readonly Entity[])[], lengths: number[]) {
  const nodes = query.nodes;
  if (nodes !== null && query.rowFilter === null) collectTableLists(query, nodes, lists, lengths);
  else {
    const source = readQueryEntities(query);
    lists.push(source.dense as Entity[]);
    lengths.push(source.length);
  }
}

/** The entity lists of a query's archetypes. Returns how many there are. */
function collectTableLists(
  query: QueryInstance,
  nodes: Archetype[],
  lists: (readonly Entity[])[],
  lengths: number[]
): number {
  const graph = query.ctx.archetypes;
  let n = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].entities.length === 0) continue;
    n = appendArchetypeLists(graph, nodes[i], lists, lengths, n);
  }
  return n;
}

function sparseLayout(query: QueryInstance): QueryLayoutCache {
  const stamp = stampMembership(query);
  if (query.layoutCache?.version === stamp) return query.layoutCache;
  const lists: (readonly Entity[])[] = [];
  const lengths: number[] = [];
  collectLists(query, lists, lengths);
  const cursors = new Uint32Array(query.ctx.pageLimit);
  const ids: number[] = [];
  let length = 0;
  for (let l = 0; l < lists.length; l++) {
    const list = lists[l];
    length += lengths[l];
    for (let i = 0; i < lengths[l]; i++) {
      const id = getEntityId(list[i]) >>> 10;
      if (cursors[id]++ === 0) ids.push(id);
    }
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
  for (let l = 0; l < lists.length; l++) {
    const list = lists[l];
    for (let i = 0; i < lengths[l]; i++) {
      const entity = list[i];
      const eid = getEntityId(entity);
      const at = cursors[eid >>> 10]++;
      offsets[at] = eid & 1023;
      entities[at] = entity;
    }
  }
  return (query.layoutCache = {
    version: stamp,
    pageCount: ids.length,
    pageIds,
    pageStarts,
    pageCounts,
    pageFirsts,
    offsets,
    entities,
  });
}

function createSelectionLayout(query: QueryInstance, binding: ViewBinding): SelectionLayout {
  const { traits, instances } = binding;
  let tables = 0;
  // Every row the query takes holds each trait it requires, wherever the trait is stored.
  let packed = query.nodes !== null;
  for (let i = 0; i < traits.length; i++) {
    if (traits[i].storage === 'table') tables++;
    if (!requiresTrait(query.masks, instances[i])) packed = false;
  }
  const layout: SelectionLayout = {
    storage: tables === 0 ? 'sparse' : tables === traits.length ? 'table' : 'mixed',
    packed,
    membership: -1,
    rows: -1,
    gathered: -1,
    gatheredRows: -1,
    runs: null,
    count: 0,
    runBuffer: [],
    pages: null,
    list: null,
    listedAt: -1,
    stores: [],
    source: null,
  };
  return (binding.layout = layout);
}

export function ensureSelectionLayout(query: QueryInstance, binding: ViewBinding): SelectionLayout {
  return binding.layout ?? createSelectionLayout(query, binding);
}

export function getQueryPages(query: QueryInstance, binding: ViewBinding): QueryPage<any>[] {
  const layout = ensureSelectionLayout(query, binding);
  if (layout.storage !== 'sparse' || readsRows(query, binding, layout)) {
    return getTablePages(query, binding, layout);
  }
  const sparse = sparseLayout(query);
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
 * The runs of consecutive entity ids in a query's own list, for a selection whose rows are entity
 * ids. Table rows of a list are found entity by entity.
 */
export function getQueryRuns(query: QueryInstance, binding: ViewBinding): number[] | null {
  if (query.isTracking || query.rechecks) return null;
  const layout = ensureSelectionLayout(query, binding);
  if (layout.storage !== 'sparse' || query.nodes !== null) return null;
  const stamp = stampMembership(query);
  if (layout.membership !== stamp) {
    layout.membership = stamp;
    const { dense, length } = readQueryEntities(query);
    layout.runs = findEntityRuns(dense as Entity[], length);
  }
  return layout.runs;
}

/**
 * Puts what a walk of a query with rows goes through in the buffers and returns how many entries
 * there are. A selection that is read row by row gets the runs of rows as one entry, which holds
 * its own entities. Any other gets the entity list of each archetype, or the one gathered
 * sequence when the query tests its entities one by one.
 */
export function layoutWalk(
  query: QueryInstance,
  binding: ViewBinding,
  buffers: IterationBuffers
): number {
  const { lists, lengths, listRuns } = buffers;
  const layout = ensureSelectionLayout(query, binding);
  if (layout.packed && buffers.iterators!.ranged === 'table') {
    layoutQueryTables(query, layout, binding.walkDepth > 1);
    if (layout.runs === null) return 0;
    lists[0] = buffers.changedEntities;
    lengths[0] = layout.count;
    listRuns[0] = layout.runs;
    return 1;
  }
  if (query.rowFilter !== null) {
    const stamp = stampMembership(query);
    if (layout.list === null || layout.listedAt !== stamp) {
      layout.list = gatherQuery(query);
      layout.listedAt = stamp;
    }
    const list = layout.list;
    if (list.length === 0) return 0;
    lists[0] = list;
    lengths[0] = list.length;
    listRuns[0] = null;
    return 1;
  }
  // Lengths are read before the walk, so an entity the callback spawns waits for the next one.
  const count = collectTableLists(query, query.nodes!, lists, lengths);
  for (let i = 0; i < count; i++) listRuns[i] = null;
  return count;
}
