import { growPageTable } from '../entity/page-table';
import { listeners } from '../trait/hooks';
import type { TraitInstance } from '../trait/types';
import { addMarkColumns } from './marks';
import { claimArchetypeId, createArchetype, EMPTY_ROW_PAGE } from './space';
import type { Archetype, ArchetypeGraph, ArchetypeSpace } from './types';

/**
 * A graph for a world in the space given. The world has leased entity pages up to the limit, and
 * the space's rows are made to cover them.
 */
export function createArchetypeGraph(space: ArchetypeSpace, pageLimit: number): ArchetypeGraph {
  growPageTable(space.rows, pageLimit, EMPTY_ROW_PAGE);
  // The world's first archetype holds the entities without a table trait. It has an id of its
  // own, since id 0 means an entity has not been given a row.
  const root = createArchetype(claimArchetypeId(space), [], []);
  space.byId[root.id] = root;
  return {
    space,
    byId: space.byId as Archetype[],
    rows: space.rows,
    root,
    nodes: [root],
    byKey: new Map([['', root]]),
    revision: 0,
    leaving: undefined,
    leavingId: -1,
    records: undefined,
    retired: [],
    merged: [],
    created: [],
    marked: [],
  };
}

/**
 * Whether nothing listens to any trait of the archetype. The answer is kept and only worked out
 * again after a listener came or went, which is a call.
 */
export /* @inline */ function isArchetypeQuiet(archetype: Archetype): boolean {
  return archetype.quietAt === listeners.revision ? archetype.quiet : findArchetypeQuiet(archetype);
}

/** Exported so the inline check above can expand in other modules. */
export function findArchetypeQuiet(archetype: Archetype): boolean {
  archetype.quietAt = listeners.revision;
  const instances = archetype.instances;
  let quiet = true;
  for (let i = 0; i < instances.length && quiet; i++) quiet = isTraitQuiet(instances[i]);
  return (archetype.quiet = quiet);
}

/**
 * Whether a trait has no subscriber, no query that is told of changes and no tracker. Remnants do
 * not count. A trait that leaves one asks for it when it is lost, and a remnant's own readers
 * find it through its log and are told by whatever gains or drops it.
 */
export function isTraitQuiet(instance: TraitInstance): boolean {
  return (
    instance.queries.length === 0 &&
    (instance.trackingQueries.length === 0 || instance.remnantLog !== null) &&
    instance.anchorRelations.length === 0 &&
    instance.addSubscriptions.count === 0 &&
    instance.removeSubscriptions.count === 0 &&
    instance.changeSubscriptions.count === 0
  );
}

/**
 * The archetype one trait away, which has the trait when this one lacks it and lacks it when
 * this one has it. Only a table trait has one.
 */
export /* @inline */ function stepArchetype(
  graph: ArchetypeGraph,
  from: Archetype,
  instance: TraitInstance
): Archetype {
  return from.edges[instance.edge] ?? linkArchetypes(graph, from, instance);
}

/** Find or create the archetype across an edge and remember the edge in both directions. */
export function linkArchetypes(
  graph: ArchetypeGraph,
  from: Archetype,
  instance: TraitInstance
): Archetype {
  const { generationId, bitflag, edge } = instance;
  const words = from.words.slice();
  while (words.length <= generationId) words.push(0);
  words[generationId] ^= bitflag;
  while (words.length !== 0 && words[words.length - 1] === 0) words.pop();
  const key = words.join(',');
  let to = graph.byKey.get(key);
  if (to === undefined) {
    const held = from.instances;
    const instances = held.includes(instance)
      ? held.filter((other) => other !== instance)
      : [...held, instance];
    to = createArchetype(claimArchetypeId(graph.space), words, instances);
    addMarkColumns(graph, to);
    graph.byId[to.id] = to;
    graph.nodes.push(to);
    graph.byKey.set(key, to);
    for (let i = 0; i < instances.length; i++) instances[i].inArchetype[to.id] = true;
    const created = graph.created;
    for (let i = 0; i < created.length; i++) created[i](to);
  }
  to.edges[edge] = from;
  return (from.edges[edge] = to);
}
