import { insertTrait } from '../trait/registry';
import { listeners } from '../hook/hook';
import { endResolutions } from '../resolution';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { addMarkColumns } from './marks';
import { claimArchetypeId, createArchetype } from './space';
import type { Archetype, ArchetypeGraph, ArchetypeSpace } from './types';

/** A graph for a world in the space given, before the world has leased an entity page. */
export function createArchetypeGraph(space: ArchetypeSpace): ArchetypeGraph {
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
    retired: [],
    created: [],
    reviewNodes: 64,
    onReview: undefined,
    onLayoutChange: undefined,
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
  archetype.readerSlots = undefined;
  const instances = archetype.instances;
  let quiet = true;
  for (let i = 0; i < instances.length && quiet; i++) quiet = isTraitQuiet(instances[i]);
  return (archetype.quiet = quiet);
}

/** Whether a trait has no subscriber, no query that is told of changes and no tracker. */
export /* @inline */ function isTraitQuiet(instance: TraitInstance): boolean {
  return instance.quiet;
}

/** Hooks and live query lists need the full publication and removal paths. */
function hasNoListeners(instance: TraitInstance) {
  return (
    instance.queries.length === 0 &&
    instance.anchorRelations.length === 0 &&
    instance.addHook.count === 0 &&
    instance.removeHook.count === 0 &&
    instance.changeHook.count === 0
  );
}

/**
 * A query can track several columns of one table. Keep its slot once for the whole table.
 * Slots let a dropped query be collected even if this table is never visited again.
 */
function collectReaders(archetype: Archetype): number[] | null {
  const instances = archetype.instances;
  const slots: number[] = [];
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    if (instance.quiet) continue;
    const queries = instance.trackingQueries;
    if (queries.length === 0 || !hasNoListeners(instance)) return null;
    // A query met under an earlier trait is found by looking, since a table has few readers.
    const earlier = slots.length;
    for (let j = 0; j < queries.length; j++) {
      const query = queries[j];
      let k = 0;
      while (k < earlier && instances[slots[k]].trackingQueries[slots[k + 1]] !== query) k += 2;
      if (k === earlier) slots.push(i, j);
    }
  }
  return slots;
}

/** Check after isArchetypeQuiet. A reader can gain a subscriber without changing slots. */
export function trackingReaderSlots(archetype: Archetype): number[] | null {
  if (archetype.readerSlots === undefined) archetype.readerSlots = collectReaders(archetype);
  const slots = archetype.readerSlots;
  if (slots === null) return null;
  for (let i = 0; i < slots.length; i += 2) {
    if (archetype.instances[slots[i]].trackingQueries[slots[i + 1]].watched) return null;
  }
  return slots;
}

/**
 * Recomputes quietness and write-watch state after a query or hook joins or leaves the trait. A
 * lookup is made for whether the traits it writes are watched, so the last watcher to leave
 * gives those lookups up.
 */
export function syncTraitQuiet(ctx: WorldContext, instance: TraitInstance) {
  instance.quiet = instance.trackingQueries.length === 0 && hasNoListeners(instance);
  const watched =
    instance.changedStamps !== null ||
    instance.valueQueries !== null ||
    instance.changeHook.count !== 0;
  if (watched === instance.watched) return;
  instance.watched = watched;
  ctx.renewQueryLookups(ctx, instance);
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

/** Finds the archetype matching node without the given table trait, falling back to byKey after jumps. */
export function findWithoutArchetype(
  graph: ArchetypeGraph,
  node: Archetype,
  generationId: number,
  bitflag: number,
  edge: number
): Archetype | undefined {
  const without = node.edges[edge];
  if (without !== undefined) return without;
  const words = node.words.slice();
  words[generationId] &= ~bitflag;
  while (words.length !== 0 && words[words.length - 1] === 0) words.pop();
  return graph.byKey.get(words.length === 0 ? '' : words.join(','));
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
    const instances: TraitInstance[] = [];
    for (let i = 0; i < held.length; i++) {
      if (held[i] !== instance) instances.push(held[i]);
    }
    if (instances.length === held.length) insertTrait(instances, instance);
    to = registerArchetype(graph, key, words, instances);
  }
  to.edges[edge] = from;
  return (from.edges[edge] = to);
}

const jumpWords: number[] = [];

/**
 * Jumps straight to the archetype reached by adding and removing multiple table traits without
 * creating empty intermediate archetypes along the way.
 */
export function jumpArchetype(
  graph: ArchetypeGraph,
  from: Archetype,
  added: TraitInstance[],
  removed: TraitInstance[]
): Archetype {
  const src = from.words;
  let len = src.length;
  for (let i = 0; i < len; i++) jumpWords[i] = src[i];
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    if (!instance.splits) continue;
    const gen = instance.generationId;
    if (gen < len) jumpWords[gen] &= ~instance.bitflag;
  }
  for (let i = 0; i < added.length; i++) {
    const instance = added[i];
    if (!instance.splits) continue;
    const gen = instance.generationId;
    while (len <= gen) jumpWords[len++] = 0;
    jumpWords[gen] |= instance.bitflag;
  }
  while (len !== 0 && jumpWords[len - 1] === 0) len--;
  let key: string;
  if (len === 0) key = '';
  else if (len === 1) key = String(jumpWords[0]);
  else {
    jumpWords.length = len;
    key = jumpWords.join(',');
  }
  let to = graph.byKey.get(key);
  if (to === undefined) {
    const words = jumpWords.slice(0, len);
    const instances: TraitInstance[] = [];
    const held = from.instances;
    for (let i = 0; i < held.length; i++) {
      const other = held[i];
      if ((words[other.generationId] & other.bitflag) !== 0) instances.push(other);
    }
    for (let i = 0; i < added.length; i++) {
      const instance = added[i];
      if (instance.splits && !held.includes(instance)) insertTrait(instances, instance);
    }
    to = registerArchetype(graph, key, words, instances);
  }
  return to;
}

function registerArchetype(
  graph: ArchetypeGraph,
  key: string,
  words: number[],
  instances: TraitInstance[]
): Archetype {
  const to = createArchetype(claimArchetypeId(graph.space), words, instances);
  addMarkColumns(graph, to);
  graph.byId[to.id] = to;
  graph.nodes.push(to);
  endResolutions();
  graph.byKey.set(key, to);
  for (let i = 0; i < instances.length; i++) instances[i].inArchetype[to.id] = true;
  const created = graph.created;
  for (let i = 0; i < created.length; i++) created[i](to);
  if (graph.nodes.length === graph.reviewNodes && graph.onReview !== undefined) {
    graph.reviewNodes *= 2;
    graph.onReview();
  }
  return to;
}
