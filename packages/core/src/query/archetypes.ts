import { getArchetype } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import type { WorldContext } from '../world/types';
import type { QueryInstance } from './types';

/** Tests a query's required, forbidden and alternative bits against a set of traits. */
export function matchesArchetype(masks: number[], words: number[]): boolean {
  let hasOr = false;
  let orMatched = false;
  for (let i = 0; i < masks.length; i += 4) {
    const word = words[masks[i]] ?? 0;
    if ((word & masks[i + 2]) !== 0) return false;
    if ((word & masks[i + 1]) !== masks[i + 1]) return false;
    const or = masks[i + 3];
    if (or !== 0) {
      hasOr = true;
      if ((word & or) !== 0) orMatched = true;
    }
  }
  return !hasOr || orMatched;
}

/** Lists an archetype with the query when it passes the query's terms on table traits. */
function offerArchetype(query: QueryInstance, archetype: Archetype) {
  if (matchesArchetype(query.rowMasks, archetype.words)) query.nodes!.push(archetype);
}

/** A query that keeps no list follows the archetypes of its world and lists those that hold its matches. */
export function joinArchetypes(ctx: WorldContext, query: QueryInstance) {
  const graph = ctx.archetypes;
  for (let i = 0; i < graph.nodes.length; i++) offerArchetype(query, graph.nodes[i]);
  // One listener serves every such query of the world.
  if (ctx.unlistedQueries.length === 0 && graph.created.length === 0) {
    graph.created.push((archetype) => {
      const queries = ctx.unlistedQueries;
      for (let i = 0; i < queries.length; i++) offerArchetype(queries[i], archetype);
    });
  }
  ctx.unlistedQueries.push(query);
}

export function leaveArchetypes(ctx: WorldContext, query: QueryInstance) {
  const queries = ctx.unlistedQueries;
  const index = queries.indexOf(query);
  if (index !== -1) {
    queries[index] = queries[queries.length - 1];
    queries.pop();
  }
}

/** The number of entities in the query's archetypes, counted again only after a list changed. */
export function countArchetypes(query: QueryInstance): number {
  const graph = query.ctx.archetypes;
  const revision = graph.revision;
  if (query.countedAt !== revision) {
    const nodes = query.nodes!;
    let count = 0;
    for (let i = 0; i < nodes.length; i++) count += nodes[i].entities.length;
    // The row of a dying entity still waits in its archetype and is not counted.
    if (graph.leaving !== undefined && nodes.includes(getArchetype(graph, graph.leaving))) count--;
    query.counted = count;
    query.countedAt = revision;
  }
  return query.counted;
}

/** A number that changes whenever a list of the archetypes does. Versions and the count only rise. */
export function stampArchetypes(nodes: Archetype[]): number {
  let stamp = nodes.length;
  for (let i = 0; i < nodes.length; i++) stamp += nodes[i].version;
  return stamp;
}
