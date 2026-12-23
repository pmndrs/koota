import { sharedSpace } from '../archetype/space';
import { $internal } from '../internal';
import { storageEpoch } from '../trait/trait';
import { isWorldProjection, refreshViewBinding } from '../view/binding';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { IterationBuffers, ViewBinding } from '../view/types';
import { appendArchetypeLists, appendArchetypeRunsAround, holdsDyingRow } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { gatherQuery, readQueryEntities, requiresTrait, stampMembership } from './sources';
import type { ColumnGlobals, QueryInstance, QueryLayout, SelectionLayout } from './types';

/** The first of offsets that follow one another, which a walk can count through. */
function consecutiveStart(rows: Uint16Array | Uint32Array): number | undefined {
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

/** Build a page layout once two walks have found the same rows. A null result keeps row order. */
export function sparseLayout(query: QueryInstance, layout: SelectionLayout): QueryLayout | null {
  const stamp = stampMembership(query);
  if (layout.walkedAt !== stamp) {
    layout.walkedAt = stamp;
    return null;
  }
  if (query.layoutCache?.version === stamp) return query.layoutCache.pages;
  const pages = groupPages(query);
  query.layoutCache = { version: stamp, pages };
  return pages;
}

function groupPages(query: QueryInstance): QueryLayout | null {
  const isolated = query.ctx.archetypes.space !== sharedSpace;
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
      // An isolated walk can visit each page once only if its rows are already together.
      if (cursors[id]++ === 0) ids.push(id);
      else if (isolated && ids[ids.length - 1] !== id) return null;
    }
  }

  // Count first so every entity can be written straight into its final page segment.
  if (!isolated) ids.sort((a, b) => a - b);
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
  return {
    pageCount: ids.length,
    pageIds,
    pageStarts,
    pageCounts,
    pageFirsts,
    offsets,
    entities,
  };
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
  let globals: ColumnGlobals | null = null;
  let argument = 0;
  for (const part of binding.projection) {
    if (typeof part === 'function' || part.type === 'read') argument++;
    else if (isWorldProjection(part)) {
      globals ??= { writable: false, terms: [] };
      if (part.type === 'global') globals.writable = true;
      const { instance } = part;
      const absent = part.type === 'globalAbsent';
      globals.terms.push({
        instance,
        at: absent || instance.trait[$internal].type === 'tag' ? -1 : argument++,
        absent,
      });
    }
  }
  const layout: SelectionLayout = {
    storage: tables === 0 ? 'sparse' : tables === traits.length ? 'table' : 'mixed',
    required,
    globals,
    packed: required && query.nodes !== null,
    rows: -1,
    runs: null,
    count: 0,
    runBuffer: [],
    list: null,
    listedAt: -1,
    tables: null,
    walkedAt: -1,
  };
  return (binding.layout = layout);
}

export function ensureSelectionLayout(query: QueryInstance, binding: ViewBinding): SelectionLayout {
  if (binding.epoch !== storageEpoch) refreshViewBinding(binding);
  return binding.layout ?? createSelectionLayout(query, binding);
}

/**
 * Lays out the rows of a query's archetypes as runs for a walk by row. A run is an archetype's
 * id, its first row and the count of entities up to its end. The runs are kept until a
 * structural change moves a row, so nested walks read the same ones. A dying entity still has a
 * row but no longer belongs to the query, so its archetype is cut around it.
 */
export function layoutRuns(query: QueryInstance, layout: SelectionLayout) {
  const graph = query.ctx.archetypes;
  // Most walks find the world as the last one left it, which one number says.
  if (layout.rows === graph.revision) return;
  layout.rows = graph.revision;
  const nodes = query.nodes!;
  const runs = layout.runBuffer;
  const leaving = graph.leaving;
  let count = 0;
  let n = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const rows = node.entities.length;
    if (rows === 0) continue;
    if (leaving !== undefined && holdsDyingRow(graph, node)) {
      runs.length = n;
      count = appendArchetypeRunsAround(graph, node, leaving, runs, count);
      n = runs.length;
    } else {
      count += rows;
      runs[n] = node.id;
      runs[n + 1] = 0;
      runs[n + 2] = count;
      n += 3;
    }
  }
  if (runs.length !== n) runs.length = n;
  layout.runs = count === 0 ? null : runs;
  layout.count = count;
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
    layoutRuns(query, layout);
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
  const count = collectTableLists(query, query.nodes!, lists, lengths);
  for (let i = 0; i < count; i++) listRuns[i] = null;
  return count;
}
