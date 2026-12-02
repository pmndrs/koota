import { getArchetype } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { $internal } from '../internal';
import type { TraitInstance } from '../trait/types';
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
  if (graph.created.length === 0) {
    graph.created.push((archetype) => {
      const queries = ctx.unlistedQueries;
      for (let i = 0; i < queries.length; i++) offerArchetype(queries[i], archetype);
    });
  }
  ctx.unlistedQueries.push(query);
}

/** Whether every entity of the query holds the trait, so a walk may be handed its value. */
function requiresTrait(query: QueryInstance, instance: TraitInstance): boolean {
  const masks = query.masks;
  for (let i = 0; i < masks.length; i += 4) {
    if (masks[i] === instance.generationId) return (masks[i + 1] & instance.bitflag) !== 0;
  }
  return false;
}

/** How many rows the archetypes have between them. */
export function countArchetypeRows(nodes: Archetype[]): number {
  let rows = 0;
  for (let i = 0; i < nodes.length; i++) rows += nodes[i].entities.length;
  return rows;
}

/** The number of entities in the query's archetypes, counted again only after a list changed. */
export function countArchetypes(query: QueryInstance): number {
  const graph = query.ctx.archetypes;
  const revision = graph.revision;
  if (query.countedAt !== revision) {
    const nodes = query.nodes!;
    let count = countArchetypeRows(nodes);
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

/**
 * What the row walks of a world have to say about moving a table trait to storage by entity id,
 * in nanoseconds as measured, as what the move would save and what it would cost. A walk that
 * names the trait would read a bit for each 32 of the rows it could match and find its matches
 * apart. A match costs a half when the walk reads the trait's value, which it then finds by
 * entity, and a tenth when it only tests for the trait, as it does for a tag or a trait it
 * excludes. A walk that does not name it stops going through each archetype the trait splits
 * off, at 3.6 each.
 */
export function weighRowWalks(
  ctx: WorldContext,
  instance: TraitInstance,
  rows: number
): { saved: number; cost: number } {
  const { generationId, bitflag } = instance;
  let saved = 0;
  let cost = 0;
  for (const query of ctx.queriesHashMap.values()) {
    const nodes = query.nodes;
    if (query.walks === 0 || nodes === null) continue;
    if (query.traitInstances.includes(instance)) {
      const read = instance.trait[$internal].type !== 'tag' && requiresTrait(query, instance);
      cost += query.walks * (20 + rows / 32 + (read ? 0.5 : 0.1) * countArchetypeRows(nodes));
    } else {
      let split = 0;
      for (let i = 0; i < nodes.length; i++) {
        if ((nodes[i].words[generationId] & bitflag) !== 0) split++;
      }
      saved += query.walks * 3.6 * split;
    }
  }
  return { saved, cost };
}
