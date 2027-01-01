import { getArchetype } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { listeners } from '../hook/hook';
import type { TraitInstance } from '../trait/types';
import { renewLookup } from '../view/lookup';
import type { ViewBinding } from '../view/types';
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

/** An archetype, whose traits are in the order of definition, or a placement, in the order named. */
type Watched = Pick<Archetype, 'instances' | 'watcherSlots' | 'watchersAt'>;

/**
 * The watched queries that an entity holding exactly these table traits is in, each once, as the
 * place of a trait in the list and the place of the query in that trait's list. The traits decide
 * them, so an entity that gains all of them at once or loses all of them at once tells these
 * queries and is matched against none. Null when something else follows one of the traits on
 * every entity: a hook, a tracker or a query that keeps a list. A subscriber of one entity is not
 * counted, since that entity carries a flag. The answer holds until a listener comes or goes.
 */
export /* @inline */ function getWatchers(of: Watched, words: number[]): number[] | null {
  return of.watchersAt === listeners.revision ? of.watcherSlots : collectWatchers(of, words);
}

/** Exported so the inline check above can expand in other modules. */
export function collectWatchers(of: Watched, words: number[]): number[] | null {
  const instances = of.instances;
  of.watchersAt = listeners.revision;
  of.watcherSlots = null;
  const slots: number[] = [];
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    if (instance.quiet) continue;
    if (
      instance.trackingQueries.length !== 0 ||
      instance.anchorRelations.length !== 0 ||
      instance.addHook.count !== instance.addHook.entityCount ||
      instance.removeHook.count !== instance.removeHook.entityCount ||
      instance.changeHook.count !== instance.changeHook.entityCount
    ) {
      return null;
    }
    const queries = instance.queries;
    for (let j = 0; j < queries.length; j++) {
      const query = queries[j];
      if (query.listed) return null;
      // Spawn and destroy tell a query that an entity without traits satisfies on their own.
      if (query.traitless || !matchesArchetype(query.masks, words)) continue;
      // A query met under an earlier trait is found by looking, since few watch one archetype.
      let k = 0;
      while (k < slots.length && instances[slots[k]].queries[slots[k + 1]] !== query) k += 2;
      if (k === slots.length) slots.push(i, j);
    }
  }
  return (of.watcherSlots = slots);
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
 * Lets go of the handles of archetypes that were retired, and of the tables a selection keeps to
 * hand out when one of them is of such an archetype. A move can retire columns even of a query
 * that never names the trait that moved.
 */
export function releaseQueryTables(ctx: WorldContext, retired: Archetype[]) {
  if (retired.length === 0) return;
  for (const { id } of retired) ctx.archetypeHandles[id] = undefined;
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
 * Gives a new lookup to each selection that reads a trait whose store has changed, or that
 * writes the trait named, which has started or stopped being watched.
 */
export function renewQueryLookups(ctx: WorldContext, written?: TraitInstance) {
  const stale = (binding: ViewBinding) =>
    written === undefined ? readsMovedStore(binding) : binding.written.includes(written);
  for (const query of ctx.queriesHashMap.values()) {
    for (const binding of query.viewBindings) {
      if (binding.view !== null && stale(binding)) renewLookup(binding.view);
    }
    if (query.targetShapes === null) continue;
    // A target shape keeps a view of each selection for every target that was read.
    for (const shape of query.targetShapes) {
      for (const binding of shape.viewBindings) {
        if (binding.targetViews === null || !stale(binding)) continue;
        for (const page of binding.targetViews) {
          if (page === undefined) continue;
          for (const view of page) if (view !== undefined) renewLookup(view);
        }
      }
    }
  }
}

function readsMovedStore({ instances, stores }: ViewBinding): boolean {
  for (let i = 0; i < instances.length; i++) if (instances[i].store !== stores[i]) return true;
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
 * Whether a query that took whole tables names the trait. Such a query needs every trait it
 * names in the tables for as long as it lives, even a filter such as Not(Tag).
 */
export function holdsInTables(ctx: WorldContext, instance: TraitInstance): boolean {
  for (const query of ctx.queriesHashMap.values()) {
    if (query.usesTables && query.traitInstances.includes(instance)) return true;
  }
  return false;
}
