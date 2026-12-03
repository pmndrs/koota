import { storageEpoch } from '../trait/trait';
import { refreshViewBinding } from '../view/binding';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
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

export function sparseLayout(query: QueryInstance): QueryLayoutCache {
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
  const pageFirsts = new Int32Array(ids.length);
  for (let i = 0; i < ids.length; i++) {
    const from = pageStarts[i];
    pageFirsts[i] = consecutiveStart(offsets.subarray(from, from + pageCounts[i])) ?? -1;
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

/**
 * Whether a walk of traits stored by entity id goes page by page. That needs the query's entities
 * listed by page, which is made again whenever they change, so it is used once two walks in a row
 * find the same entities. A walk that finds them changed goes row by row, which keeps nothing.
 */
export function walksPages(query: QueryInstance, layout: SelectionLayout) {
  const stamp = stampMembership(query);
  if (layout.walkedAt === stamp) return true;
  layout.walkedAt = stamp;
  return false;
}

function createSelectionLayout(query: QueryInstance, binding: ViewBinding): SelectionLayout {
  const { traits, instances } = binding;
  let tables = 0;
  // Every entity the query takes holds each trait it requires, wherever the trait is stored.
  let required = true;
  for (let i = 0; i < traits.length; i++) {
    if (instances[i].splits) tables++;
    if (!requiresTrait(query.masks, instances[i])) required = false;
  }
  const layout: SelectionLayout = {
    storage: tables === 0 ? 'sparse' : tables === traits.length ? 'table' : 'mixed',
    required,
    packed: required && query.nodes !== null,
    rows: -1,
    pagesAt: -1,
    gatheredRows: -1,
    runs: null,
    count: 0,
    runBuffer: [],
    pages: null,
    list: null,
    listedAt: -1,
    stores: [],
    source: null,
    rowGroups: null,
    rowGroupsAt: -1,
    rowGroupsRows: -1,
    rowWalk: null,
    walkedAt: -1,
    idWalks: null,
    groupWalk: null,
  };
  return (binding.layout = layout);
}

export function ensureSelectionLayout(query: QueryInstance, binding: ViewBinding): SelectionLayout {
  if (binding.epoch !== storageEpoch) refreshViewBinding(binding);
  return binding.layout ?? createSelectionLayout(query, binding);
}

export function getQueryPages(query: QueryInstance, binding: ViewBinding): QueryPage<any>[] {
  const layout = ensureSelectionLayout(query, binding);
  if (layout.storage !== 'sparse' || readsRows(query, layout)) {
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
      start: sparse.pageFirsts[index] < 0 ? undefined : sparse.pageFirsts[index],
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
 * Puts what a walk of a query with rows goes through in the buffers and returns how many entries
 * there are. A selection that is read row by row gets the runs of rows as one entry, which holds
 * its own entities. Any other gets the entity list of each archetype, or one gathered list when
 * the query takes only the marked rows.
 */
export function layoutWalk(
  query: QueryInstance,
  binding: ViewBinding,
  buffers: IterationBuffers
): number {
  const { lists, lengths, listRuns } = buffers;
  const layout = ensureSelectionLayout(query, binding);
  if (layout.packed && buffers.iterators!.ranged) {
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
