import { PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import {
  appendArchetypeRunsAround,
  getArchetypeColumns,
  groupRows,
  holdsDyingRow,
} from '../archetype/rows';
import type { ArchetypeGraph } from '../archetype/types';
import { getColumnPage } from '../storage/stores';
import type { TraitInstance } from '../trait/types';
import type { ViewBinding } from '../view/types';
import { collectLists, consecutiveStart } from './layout';
import { stampArchetypes } from './archetypes';
import { stampMembership } from './sources';
import type { QueryInstance, QueryPage, SelectionLayout } from './types';

/**
 * Whether the pages of a selection are runs of rows. The rows of the query have to be all
 * matches, and every trait the selection hands out needs a column in each of its archetypes.
 */
export function readsRows(query: QueryInstance, binding: ViewBinding, layout: SelectionLayout) {
  return query.nodes !== null && query.rowFilter === null && layout.packed;
}

/**
 * Lays a query's archetypes out as runs of rows, one run each. The runs are the walk's record of
 * how many rows each archetype had when it started, so a row a callback adds waits for the next
 * walk. A walk that tests its entities skips the rows that fail as it goes, so its runs are the
 * same. A dying entity's row waits in its archetype while nothing lists the entity, and the run
 * is cut around it.
 *
 * The runs are written again whenever a row anywhere has moved, in one pass over the
 * archetypes that allocates nothing. Only a walk nested in another of the same selection gets a
 * list of its own, since the outer walk still reads the one it started with.
 */
export function layoutQueryTables(query: QueryInstance, layout: SelectionLayout, nested: boolean) {
  const graph = query.ctx.archetypes;
  // Most walks find the world as the last one left it, which one number says.
  if (layout.rows === graph.revision) return;
  layout.rows = graph.revision;
  const nodes = query.nodes!;
  const runs = nested ? [] : layout.runBuffer;
  const leaving = graph.leaving;
  let count = 0;
  let n = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const rows = node.entities.length;
    if (rows === 0) continue;
    if (leaving !== undefined && holdsDyingRow(graph, node)) {
      runs.length = n;
      count = appendArchetypeRunsAround(graph, node, [leaving], runs, count);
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
  layout.runBuffer = runs;
  layout.runs = count === 0 ? null : runs;
  layout.count = count;
}

/** The row numbers in order. Pages of consecutive rows hand out stretches of it. */
let consecutive = new Uint32Array(0);

/** A stretch of consecutive row numbers. The shared list is made longer when a run needs it. */
function consecutiveRows(start: number, count: number): Uint32Array {
  const end = start + count;
  if (end > consecutive.length) {
    consecutive = new Uint32Array(Math.max(PAGE_SIZE, end * 2));
    for (let i = 0; i < consecutive.length; i++) consecutive[i] = i;
  }
  return consecutive.subarray(start, end);
}

/**
 * Pages for a selection that is read as rows, or that reads a table trait. Read as rows it gets a
 * page per run. Any other is gathered from the query's whole sequence.
 */
export function getTablePages(
  query: QueryInstance,
  binding: ViewBinding,
  layout: SelectionLayout
): QueryPage<any>[] {
  const graph = query.ctx.archetypes;
  if (readsRows(query, binding, layout)) {
    layoutQueryTables(query, layout, binding.walkDepth !== 0);
    // Pages outlive a row that moved in another archetype, so they follow the query's own.
    const stamp = stampArchetypes(query.nodes!);
    if (layout.membership === stamp && layout.pages !== null) return layout.pages;
    layout.membership = stamp;
    const pages: QueryPage<any>[] = [];
    if (layout.runs !== null) appendRunPages(graph, layout.runs, binding.instances, layout, pages);
    return (layout.pages = pages);
  }
  // Gathered pages follow the query's entities and where their rows are.
  const stamp = stampMembership(query);
  if (layout.gathered === stamp && layout.gatheredRows === graph.revision && layout.pages !== null) {
    return layout.pages;
  }
  layout.gathered = stamp;
  layout.gatheredRows = graph.revision;
  const lists: (readonly Entity[])[] = [];
  const lengths: number[] = [];
  collectLists(query, lists, lengths);
  const pages: QueryPage<any>[] = [];
  for (let i = 0; i < lists.length; i++) gatherPages(graph, binding, lists[i], lengths[i], pages);
  return (layout.pages = pages);
}

/**
 * One page per run. A run that covers its archetype borrows the archetype's own entity list and
 * counts the rows it had when the page was made, so rows appended later stay outside it. Any
 * other run copies its stretch of the list.
 */
function appendRunPages(
  graph: ArchetypeGraph,
  runs: number[],
  instances: TraitInstance[],
  layout: SelectionLayout,
  pages: QueryPage<any>[]
) {
  for (let r = 0, first = 0; r < runs.length; r += 3) {
    const id = runs[r];
    const start = runs[r + 1];
    const count = runs[r + 2] - first;
    first = runs[r + 2];
    const entities = graph.byId[id].entities;
    const rows = consecutiveRows(start, count);
    pages.push({
      index: pages.length,
      start,
      entities: count === entities.length ? entities : entities.slice(start, start + count),
      stores: (layout.stores[id] ??= instances.map((instance) =>
        getArchetypeColumns(graph, instance, id)
      )),
      indices: instances.map(() => rows),
      count,
    });
  }
}

function sameRows(first: Uint32Array, rows: number[]) {
  for (let i = 0; i < first.length; i++) if (first[i] !== rows[i]) return false;
  return true;
}

/**
 * Pages built entity by entity. The entities are grouped by the archetype of their row, and by
 * their entity page as well when the selection also reads traits stored by entity id. A trait
 * the archetype lacks reads the row that stands in for it.
 */
function gatherPages(
  graph: ArchetypeGraph,
  binding: ViewBinding,
  entities: readonly Entity[],
  length: number,
  pages: QueryPage<any>[]
) {
  const { instances, traits } = binding;
  const mixed = traits.some((trait) => trait.storage !== 'table');
  const groups = groupRows(graph, entities, length, mixed);
  for (let g = 0; g < groups.length; g++) {
    const { archetype, page, entities: members, rows: tableRows, ids } = groups[g];
    const rows = Uint32Array.from(tableRows);
    const idRows = mixed && !sameRows(rows, ids) ? Uint16Array.from(ids) : rows;
    const stores: ReturnType<typeof getColumnPage>[] = [];
    const indices: (Uint16Array | Uint32Array)[] = [];
    for (let j = 0; j < instances.length; j++) {
      const instance = instances[j];
      if (traits[j].storage !== 'table') {
        stores.push(getColumnPage(instance, page));
        indices.push(idRows);
      } else {
        stores.push(getArchetypeColumns(graph, instance, archetype));
        indices.push(instance.inArchetype[archetype] ? rows : new Uint32Array(members.length));
      }
    }
    const first = indices[0];
    pages.push({
      index: pages.length,
      start: indices.every((other) => other === first) ? consecutiveStart(first) : undefined,
      entities: members,
      stores,
      indices,
      count: members.length,
    });
  }
}
