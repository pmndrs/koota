import { findWithoutArchetype } from '../archetype/graph';
import { getArchetype } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { runAtChange } from '../command/buffer';
import { $internal } from '../internal';
import { reviewTagSplits, reviewWindow } from '../trait/promotion';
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

/**
 * Lets go of the tables a selection keeps to hand out when one of them is of an archetype that
 * was retired. A move can retire columns even of a query that never names the trait that moved.
 */
export function releaseQueryTables(ctx: WorldContext, retired: Archetype[]) {
  if (retired.length === 0) return;
  for (const query of ctx.queriesHashMap.values()) {
    for (const { layout } of query.viewBindings) {
      const byId = layout?.tables?.byId;
      if (byId === undefined) continue;
      for (const { id } of retired) {
        if (byId[id] === undefined) continue;
        layout!.tables = null;
        break;
      }
    }
  }
}

/**
 * Retires the lookup of each selection that reads a trait whose store has changed. The first
 * call to a retired lookup gives its view a new one.
 */
export function retireQueryLookups(ctx: WorldContext) {
  for (const query of ctx.queriesHashMap.values()) {
    for (const { view, instances, stores } of query.viewBindings) {
      if (view === null || view.lookupState === undefined) continue;
      for (let i = 0; i < instances.length; i++) {
        if (instances[i].store === stores[i]) continue;
        view.lookupState.moved = true;
        view.lookupState = undefined;
        break;
      }
    }
  }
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
 * Has the trait domain review the world's storage when a query has been walked 64 times since
 * the last review, on what the walks of every query have shown since then.
 *
 * The tags that split a frequently walked query into many sparsely populated archetypes are
 * reviewed too, even when they are never removed, each time the query's walks double.
 */
export function reviewWalks(ctx: WorldContext, query: QueryInstance) {
  reviewWindow(ctx);
  if (query.walks < query.reviewSplits) return;
  query.reviewSplits *= 2;
  if (query.nodes === null || query.nodes.length < 16) return;
  runAtChange(ctx, () => {
    const nodes = query.nodes;
    if (nodes !== null && nodes.length >= 16) return reviewTagSplits(nodes, false);
  });
}

/**
 * Starts the next window of walks for every query of a world, once its storage is reviewed.
 *
 * A window is 64 walks of a query. A query walked many times a frame ends one often, so the
 * next window is as many walks of the most walked query as make the review cost a sixteenth of
 * what the walks do, up to 4096. Both are weighed in nanoseconds: 16 for each archetype a
 * weighed trait was looked for in, against 20 for a walk, 6 for each archetype with rows and 1
 * for each row.
 */
export function closeWalkWindow(ctx: WorldContext, weighed: number) {
  let length = 64;
  if (weighed !== 0) {
    let walked = 0;
    let most = 0;
    for (const query of ctx.queriesHashMap.values()) {
      const walks = query.walks - query.seenWalks;
      const nodes = query.nodes;
      if (walks === 0 || nodes === null) continue;
      let visit = 20;
      for (let i = 0; i < nodes.length; i++) {
        const rows = nodes[i].entities.length;
        if (rows !== 0) visit += 6 + rows;
      }
      walked += walks * visit;
      if (walks > most) most = walks;
    }
    const reviewed = 16 * weighed * ctx.archetypes.nodes.length;
    if (walked !== 0) {
      length = Math.min(4096, Math.max(64, Math.ceil((16 * reviewed * most) / walked)));
    }
  }
  for (const query of ctx.queriesHashMap.values()) {
    query.seenWalks = query.walks;
    query.reviewWalks = query.walks + length;
  }
}

/**
 * What the queries of a world have to say about where a trait is stored.
 *
 * A query whose tables were handed out needs every trait it names in the tables, for as long
 * as it lives.
 *
 * The walks of rows are weighed in nanoseconds as measured, as what storing the trait by entity
 * id saves them and what it costs them, either for the walks since the last review of storage
 * or for every walk made. A walk that names the trait pays 2.2 for each word of its two-level
 * mark bitmap that it scans and 0.95 per matched row to read a data record by entity id or 0.55
 * to test a mark bit. A walk that does not name it stops visiting each archetype that merges
 * into its counterpart without the trait, saving 6 ns per merge, and as much again for each
 * archetype a tag is known to split, when that count is given.
 */
export function weighRowWalks(
  ctx: WorldContext,
  instance: TraitInstance,
  split: number,
  sinceReview: boolean
) {
  const { generationId, bitflag, edge, splits } = instance;
  const isTag = instance.trait[$internal].type === 'tag';
  const graph = ctx.archetypes;
  // A trait already stored by entity id is weighed from its marks, which count its holders in
  // each archetype. It has them once a walk of rows tests it.
  const slot = splits || instance.marks === null ? -1 : instance.marks.slot;
  let saved = 0;
  let cost = 0;
  let named = instance.queries.length !== 0;
  let needsTable = false;
  for (const query of ctx.queriesHashMap.values()) {
    const names = query.traitInstances.includes(instance);
    if (names) {
      named = true;
      // Even a filter such as Not(Tag) must stay in tables for its query to match whole ones.
      if (query.usesTables) needsTable = true;
    }
    const nodes = query.nodes;
    const walks = sinceReview ? query.walks - query.seenWalks : query.walks;
    if (walks === 0 || nodes === null) continue;
    if (names) {
      const required = requiresTrait(query, instance);
      let matched = 0;
      let scanned = 0;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const len = node.entities.length;
        if (len === 0) continue;
        scanned += len;
        if (!splits) {
          matched += required && slot !== -1 ? node.markCounts[slot] : len;
          continue;
        }
        matched += len;
        if (required) {
          const without = findWithoutArchetype(graph, node, generationId, bitflag, edge);
          if (without !== undefined) scanned += without.entities.length;
        }
      }
      // Two-level markHeads skip 1024 empty rows per bit, capping scanned words for rare traits.
      const markWords = Math.min(scanned / 32, scanned / 1024 + matched);
      const perMatch = !isTag && required ? 0.95 : 0.55;
      cost += walks * (20 + 2.2 * markWords + perMatch * matched);
    } else {
      let merged = split;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (!splits) {
          // An archetype only some of whose entities hold the trait is two in tables.
          const held = slot === -1 ? 0 : node.markCounts[slot];
          if (held !== 0 && held !== node.entities.length) merged++;
          continue;
        }
        if (node.entities.length === 0 || (node.words[generationId] & bitflag) === 0) continue;
        const without = findWithoutArchetype(graph, node, generationId, bitflag, edge);
        if (without !== undefined && without.entities.length !== 0) merged++;
      }
      saved += walks * 6 * merged;
    }
  }
  return { saved, cost, named, needsTable };
}
