import { appendArchetypeRunsAround, holdsDyingRow } from '../archetype/rows';
import type { QueryInstance, SelectionLayout } from './types';

/**
 * Lays a query's archetypes out as runs of rows, one run each. The runs are the walk's record of
 * how many rows each archetype had when it started, so a row a callback adds waits for the next
 * walk. A walk that takes only marked rows passes over the others as it goes, so its runs are
 * the same. A dying entity's row waits in its archetype while nothing lists the entity, and the run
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
  layout.runBuffer = runs;
  layout.runs = count === 0 ? null : runs;
  layout.count = count;
}
