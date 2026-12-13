import { appendArchetypeRunsAround, holdsDyingRow } from '../archetype/rows';
import type { QueryInstance, SelectionLayout } from './types';

/**
 * Nested walks borrow the same runs until a structural change moves a row. Marked walks
 * test rows as they go. A dying entity still has a row but no longer belongs to the query.
 */
export function layoutQueryTables(query: QueryInstance, layout: SelectionLayout) {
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
