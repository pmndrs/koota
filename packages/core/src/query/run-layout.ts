import { getRow, groupRows } from '../archetype/rows';
import type { ArchetypeGraph } from '../archetype/types';
import { getEntityId, PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import { getColumnPage } from '../storage/stores';
import type { TraitInstance } from '../trait/types';
import type { ViewBinding } from '../view/types';
import { ensureSelectionLayout, sparseLayout } from './layout';
import { readMarkedRows, readQueryEntities, stampMembership } from './sources';
import type { QueryInstance, QueryRun, SelectionLayout } from './types';

/**
 * A query's entities as runs of consecutive rows. Every column of a run is read at the same
 * row, so the selected traits have to share one kind of row: all in tables, where the row is the
 * entity's place in its archetype, or all stored by entity id, where it is the id within its
 * page. A selection of both has no row in common and throws. A trait stored by entity id can
 * still be a term of the query, and then the runs are the stretches of rows that hold it.
 *
 * The runs are kept until the query's entities change.
 */
export function getQueryRuns(query: QueryInstance, binding: ViewBinding): QueryRun<any>[] {
  const layout = ensureSelectionLayout(query, binding);
  if (layout.storage === 'mixed') {
    throw new Error(
      'Koota: runs() reads columns that share a row, so the selected traits must all have the same storage. Select the table traits or the sparse ones, or use each().'
    );
  }
  const graph = query.ctx.archetypes;
  const stamp = stampMembership(query);
  const byId = layout.storage === 'sparse' && binding.instances.length !== 0;
  const rows = byId || !query.listed ? -1 : graph.revision;
  if (layout.runList !== null && layout.runListAt === stamp && layout.runListRows === rows) {
    return layout.runList;
  }
  layout.runListAt = stamp;
  layout.runListRows = rows;
  const runs: QueryRun<any>[] = [];
  if (byId) appendIdRuns(query, binding.instances, runs);
  else appendTableRuns(query, graph, binding.instances, layout, runs);
  return (layout.runList = runs);
}

/** Where the table runs of a query are written as an archetype id, a first row and an end row. */
const found: number[] = [];

function appendTableRuns(
  query: QueryInstance,
  graph: ArchetypeGraph,
  instances: TraitInstance[],
  layout: SelectionLayout,
  runs: QueryRun<any>[]
) {
  const nodes = query.nodes;
  let n = 0;
  if (nodes === null) {
    // A query that keeps a list is gathered entity by entity and its rows are put in order.
    const source = readQueryEntities(query);
    const groups = groupRows(graph, source.dense as Entity[], source.length, false);
    for (let g = 0; g < groups.length; g++) {
      const { archetype, rows } = groups[g];
      rows.sort((a, b) => a - b);
      for (let i = 0; i < rows.length; i++) {
        if (i !== 0 && rows[i] === rows[i - 1] + 1) found[n - 1] = rows[i] + 1;
        else {
          found[n] = archetype;
          found[n + 1] = rows[i];
          found[n + 2] = rows[i] + 1;
          n += 3;
        }
      }
    }
  } else {
    if (query.rowFilter !== null) n = readMarkedRows(query).runs(query.ctx, nodes, found);
    else {
      for (let i = 0; i < nodes.length; i++) {
        const count = nodes[i].entities.length;
        if (count === 0) continue;
        found[n] = nodes[i].id;
        found[n + 1] = 0;
        found[n + 2] = count;
        n += 3;
      }
    }
    // A dying entity's row waits in its archetype while no query lists the entity.
    if (graph.leaving !== undefined) n = cutRow(graph, graph.leaving, n);
  }
  for (let i = 0; i < n; i += 3) {
    const id = found[i];
    const start = found[i + 1];
    const end = found[i + 2];
    for (let j = 0; j < instances.length; j++) {
      if (!instances[j].inArchetype[id]) {
        throw new Error('Koota: runs() reads only traits that every entity of the query holds.');
      }
    }
    // Every run literal lists its fields in this order, so all runs share one hidden class. The
    // entities are the archetype's own list, which a row indexes as it does a column.
    runs.push({
      columns: (layout.stores[id] ??= instances.map((instance) => getColumnPage(instance, id))),
      start,
      end,
      entities: graph.byId[id].entities,
    });
  }
}

/** Takes one row out of the runs written so far and returns how many numbers there are now. */
function cutRow(graph: ArchetypeGraph, entity: Entity, n: number): number {
  const eid = getEntityId(entity);
  const row = getRow(graph, eid);
  for (let i = 0; i < n; i += 3) {
    const start = found[i + 1];
    const end = found[i + 2];
    if (graph.byId[found[i]].entities[row] !== entity || row < start || row >= end) continue;
    if (row === start && row + 1 === end) {
      found.copyWithin(i, i + 3, n);
      return n - 3;
    }
    if (row === start) found[i + 1] = row + 1;
    else if (row + 1 === end) found[i + 2] = row;
    else {
      found.copyWithin(i + 6, i + 3, n);
      found[i + 2] = row;
      found[i + 3] = found[i];
      found[i + 4] = row + 1;
      found[i + 5] = end;
      return n + 3;
    }
    return n;
  }
  return n;
}

/**
 * Runs of consecutive entity ids, page by page, for traits stored by entity id. The runs of a
 * page share one list of its entities by id, so a row indexes it as it does a column.
 */
function appendIdRuns(query: QueryInstance, instances: TraitInstance[], runs: QueryRun<any>[]) {
  const sparse = sparseLayout(query);
  for (let p = 0; p < sparse.pageCount; p++) {
    const id = sparse.pageIds[p];
    const first = sparse.pageStarts[p];
    const last = first + sparse.pageCounts[p];
    const entities = new Array<Entity>(PAGE_SIZE);
    for (let i = first; i < last; i++) entities[sparse.offsets[i]] = sparse.entities[i];
    const columns = instances.map((instance) => getColumnPage(instance, id));
    let start = -1;
    for (let row = 0; row <= PAGE_SIZE; row++) {
      if (row !== PAGE_SIZE && entities[row] !== undefined) {
        if (start === -1) start = row;
      } else if (start !== -1) {
        runs.push({ columns, start, end: row, entities });
        start = -1;
      }
    }
  }
}
