/**
 * The trait domain owns which storage each trait uses. A trait starts in tables and declared
 * storage is kept. Each world chooses the storage of every other trait from what the app asks
 * the world to hold, so that observing a world has no effect on its storage.
 *
 * 1. A move preserves membership and values and fires no hooks.
 * 2. Only moveTrait moves a registered trait, in one world. The world holds no rows at the time,
 *    with no walk or hook open and no entity dying. A blocked automatic review waits for another
 *    change. An explicit table request waits for the walk or hook to end.
 * 3. One signal. A move ends with signalStorage, which advances the storage epoch and gives the
 *    world's trait a new storage key. Whatever is compiled or bound against a storage keeps one
 *    of the two. The queries of the world are told where its rows went.
 * 4. A storage choice reads the world's removals of the trait, the rounds of its systems, the
 *    fragmentation of its tables and its queries that took whole tables. A query that takes
 *    whole tables keeps its traits in tables for as long as it lives. A walk, a count, a
 *    listener, a system that only reads or another world leaves nothing a storage choice reads,
 *    so none of them can change row order.
 * 5. A trait in doubt stays in tables. Leaving them is for good unless a query asks for whole
 *    tables, and an app that knows better declares the trait sparse.
 *
 * Queries ask for tables and follow the signal. Nothing here imports them.
 */
import { findWithoutArchetype } from '../archetype/graph';
import { enterTables, leaveTables } from '../archetype/merge';
import { ensureTraitTable, sharedSpace } from '../archetype/space';
import type { Archetype } from '../archetype/types';
import { holdsRows, runAtChange, runAtRest } from '../command/buffer';
import { $internal } from '../internal';
import { noop } from '../storage/accessors';
import { dropColumns } from '../storage/table';
import type { TraitStorage } from '../storage/types';
import type { WorldContext } from '../world/types';
import { dropEntityMembership, holdTraitMembership } from './membership';
import { getTraitInstance } from './registry';
import { ensureSharedStore, releaseStorePages } from './shared-records';
import { applyStorage, isMovable, signalStorage, type WritableContext } from './trait';
import type { Trait, TraitInstance } from './types';

/**
 * A trait starts in tables, on the assumption that an entity holds it for life. A live removal
 * proves otherwise, and each removal is counted. The trait's storage is reviewed each time the
 * count doubles.
 */
export function requestReview(ctx: WorldContext, instance: TraitInstance) {
  expireRemovals(ctx, instance);
  while (instance.reviewAt <= instance.removes) instance.reviewAt *= 2;
  if (isMovable(instance.context)) runAtRest(ctx, automaticReview(instance));
}

/**
 * Removals count for less as the app's schedule goes round, so a trait leaves the tables for
 * removals that keep coming and not for the sum of a long run. The count halves for each window
 * of 64 rounds that has passed since it was last brought up to date, which a review and a
 * command over many entities do. A world that runs no systems has no rounds and keeps its count.
 */
function expireRemovals(ctx: WorldContext, instance: TraitInstance) {
  const window = ctx.round >> 6;
  if (window === instance.removesWindow) return;
  // A shift reads its count modulo 32.
  instance.removes >>= Math.min(window - instance.removesWindow, 31);
  instance.removesWindow = window;
}

/**
 * A command that removes from many entities at once counts a quarter of them, whether their
 * rows leave together or one by one for a listener. One such removal over every holder moves
 * nothing, and one in every round still adds up. This notes the count each trait starts from.
 */
export function startBulkRemoval(ctx: WorldContext, traits: readonly unknown[]) {
  for (let i = 0; i < traits.length; i++) {
    const instance = findCounted(ctx, traits[i]);
    if (instance === undefined) continue;
    expireRemovals(ctx, instance);
    instance.removesMark = instance.removes;
  }
}

/** Keeps a quarter of what the command added to each count. */
export function endBulkRemoval(ctx: WorldContext, traits: readonly unknown[]) {
  for (let i = 0; i < traits.length; i++) {
    const instance = findCounted(ctx, traits[i]);
    if (instance === undefined) continue;
    const mark = instance.removesMark;
    if (instance.removes > mark) instance.removes = mark + ((instance.removes - mark + 3) >> 2);
  }
}

/** The world's instance of a plain trait a removal names, which is the kind whose removals count. */
function findCounted(ctx: WorldContext, trait: unknown): TraitInstance | undefined {
  if (typeof trait !== 'function' || (trait as Trait)[$internal].kind !== 'trait') return;
  return getTraitInstance(ctx.traitInstances, trait as Trait);
}

/** A blocked automatic move needs a fresh row change in the world. */
function automaticReview({ trait, context }: TraitInstance) {
  const storage = context as WritableContext;
  return (storage.review ??= function review(ctx) {
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) return;
    const storage = chooseStorage(ctx, instance);
    if (storage !== instance.context.storage && moveTrait(ctx, instance, storage)) {
      runAtChange(ctx, review);
    }
  });
}

/**
 * Brings a trait back to the tables for a query that takes whole tables, which has already
 * checked for declared sparse traits. True when the world holds rows, so the move has to wait.
 */
export function requestTable(ctx: WorldContext, instance: TraitInstance) {
  return moveTrait(ctx, instance, 'table', true);
}

/**
 * The storage a world should give a trait.
 *
 * A query that took whole tables keeps the trait in the tables. A trait stored by entity id
 * stays there otherwise.
 *
 * A trait leaves the tables only on a minimum of evidence, so setup that adds and removes it
 * moves nothing: removals that come to twice the rows of the tables it splits and to no less
 * than 64, or for a tag at least 8 archetypes that it splits into pairs of under 32 rows on
 * average.
 */
function chooseStorage(ctx: WorldContext, instance: TraitInstance): TraitStorage {
  const context = instance.context;
  if (!isMovable(context)) return context.storage;
  if (ctx.holdsInTables(ctx, instance)) return 'table';
  if (!instance.splits) return 'sparse';
  const { generationId, bitflag, edge, removes } = instance;
  const graph = ctx.archetypes;
  const nodes = graph.nodes;
  let rows = 0;
  let merged = 0;
  let mergedRows = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if ((node.words[generationId] & bitflag) === 0) continue;
    const length = node.entities.length;
    const without = findWithoutArchetype(graph, node, generationId, bitflag, edge);
    const withoutLength = without === undefined ? 0 : without.entities.length;
    if (length !== 0 && withoutLength !== 0) {
      merged++;
      mergedRows += length + withoutLength;
    }
    rows += length + withoutLength;
  }
  const floor = Math.max(2 * rows, 64);
  const fragments = context.type === 'tag' && merged >= 8 && mergedRows < merged * 32;
  if (removes >= floor || fragments) return 'sparse';
  // The next review comes when the removals reach the minimum, where a doubled count may pass it.
  if (floor < instance.reviewAt) instance.reviewAt = floor;
  return 'table';
}

/**
 * Moves a trait in its world. The world must hold no rows, with no walk or hook open and no
 * entity dying, since rows move and every compiled reader of the trait is replaced. Only the
 * world between commands or asking for tables may have a scope open. True when the world blocks
 * the move, before anything is touched. A group of tags leaving together collects the retired
 * tables and updates the queries once.
 */
function moveTrait(
  ctx: WorldContext,
  instance: TraitInstance,
  to: TraitStorage,
  scoped = false,
  retiredTogether?: Archetype[]
): boolean {
  if (ctx.archetypes.leavingId !== -1 || holdsRows(ctx)) return true;
  if (ctx.scopeDepth !== 0 && !scoped) return true;
  const { trait } = instance;
  const context = instance.context as WritableContext;
  // A value is read with the accessors of the storage it leaves and written with those of the
  // storage it joins.
  const { get, remove } = context;
  applyStorage(trait, context, to);
  instance.set = context.set;
  const add = context.add;
  const write = context.rowAccessors?.write;
  const graph = ctx.archetypes;
  const revision = graph.revision;
  const pending = ctx.pendingGraphReview;
  const from = instance.store;
  ctx.removalWordsAt = -1;
  // The table stays in its space while the trait is away, and so do the reader, writer and
  // list of archetypes the trait first took from it. They serve again when it comes back.
  const table = ensureTraitTable(graph.space, trait);
  if (to === 'sparse') {
    const store =
      graph.space === sharedSpace ? (ensureSharedStore(trait) as never) : context.createStore();
    instance.splits = false;
    if (graph.space === sharedSpace) trait[$internal].sharedMask.tables--;
    instance.store = store;
    instance.inArchetype = [];
    const retired = leaveTables(
      graph,
      instance,
      (eid) => get(ctx, eid, from),
      (eid, value) => {
        add(ctx, eid, store, value as never);
        holdTraitMembership(eid, instance);
      }
    );
    for (let j = 0; j < retired.length; j++) {
      table.inArchetype[retired[j].id] = false;
      dropColumns(table.store, retired[j].id);
    }
    if (retiredTogether === undefined) ctx.relocateQueries(ctx, retired);
    else for (let j = 0; j < retired.length; j++) retiredTogether.push(retired[j]);
  } else {
    instance.splits = true;
    if (graph.space === sharedSpace) trait[$internal].sharedMask.tables++;
    instance.store = table.store as never;
    instance.inArchetype = table.inArchetype;
    // Every mark goes with the membership it followed. The column of marks stays, empty, and
    // is filled again if the trait leaves again.
    enterTables(
      graph,
      instance,
      (eid) => {
        const value = get(ctx, eid, from);
        if (remove !== noop) remove(eid, from);
        dropEntityMembership(eid, instance);
        return value;
      },
      (archetype, row, value) => write?.(table.store, archetype, row, value)
    );
    // The store worlds share by entity id stays for the trait's readers by entity, which a
    // trait keeps for good. It keeps no page of this world.
    if (from === trait[$internal].sharedStore) releaseStorePages(from, ctx.entityIndex.ownedPages);
    ctx.relocateQueries(ctx, []);
  }
  // A storage move changes table revisions, but only an app change can wake a review.
  // New destinations can themselves cross the graph threshold.
  if (ctx.changeMark === revision) ctx.changeMark = graph.revision;
  if (pending === undefined && ctx.pendingGraphReview !== undefined) {
    ctx.pendingGraphReview = undefined;
    runAtChange(ctx, reviewGraphFragmentation);
  }
  signalStorage(context);
  return false;
}

/**
 * Stores a trait by entity id for a save that leaves its records out, so the trait takes no part
 * in the rows the save holds. A declared storage and a query that takes whole tables keep the
 * trait in the tables.
 */
export function leaveSavedTables(ctx: WorldContext, instance: TraitInstance) {
  if (!instance.splits || !isMovable(instance.context) || ctx.holdsInTables(ctx, instance)) return;
  moveTrait(ctx, instance, 'sparse');
}

/** Gives a trait the storage a saved world had chosen for it, before the world holds any entity. */
export function restoreStorage(ctx: WorldContext, instance: TraitInstance, to: TraitStorage) {
  if (instance.context.storage !== to) moveTrait(ctx, instance, to);
}

/**
 * The reviews that wait for the app's next change, each as the trait it is for, or undefined for
 * the review of the tables. A saved world keeps them, since they decide when rows next move.
 */
export function listWaitingReviews(ctx: WorldContext): (TraitInstance | undefined)[] {
  return ctx.atChange.map((work) => {
    for (const trait of ctx.traits) {
      const instance = getTraitInstance(ctx.traitInstances, trait)!;
      if (instance.context.review === work) return instance;
    }
    return undefined;
  });
}

/** Has a review wait for the app's next change again, as it did in a saved world. */
export function awaitReview(ctx: WorldContext, instance: TraitInstance | undefined) {
  runAtChange(ctx, instance === undefined ? reviewGraphFragmentation : automaticReview(instance));
}

/** Whether a trait is a tag in tables that the trait domain may move. */
function isMovableTag(instance: TraitInstance): boolean {
  const context = instance.context;
  return instance.splits && context.type === 'tag' && isMovable(context);
}

/**
 * Check for fragmentation each time the world doubles, in archetypes or in entity ids. A single
 * walk can queue enough tag additions to create thousands of tables, so the command log checks
 * between commands.
 */
export function requestGraphFragmentationReview(ctx: WorldContext) {
  ctx.pendingGraphReview = reviewGraphFragmentation;
  ctx.unsettled = true;
}

function reviewGraphFragmentation(ctx: WorldContext) {
  const graph = ctx.archetypes;
  if (reviewTagSplits(ctx)) return true;
  // Keep the review threshold low when a move collapsed the graph, or back off exponentially.
  graph.reviewNodes = Math.max(64, graph.nodes.length * 2);
}

/**
 * Finds the movable tags that split the world's populated archetypes into small tables. The
 * archetypes that share a non-tag core form a group, and a tag splits a group when only some of
 * its archetypes hold the tag. A tag is found when the groups it splits come to at least 8 tables
 * that average under 16 rows.
 */
function findCombinatorialTags(nodes: Archetype[]): Set<TraitInstance> {
  const groups = new Map<string, { nodes: Archetype[]; rows: number; largest: Archetype }>();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const len = node.entities.length;
    if (len === 0) continue;
    const instances = node.instances;
    const coreIds: number[] = [];
    for (let j = 0; j < instances.length; j++) {
      if (!isMovableTag(instances[j])) coreIds.push(instances[j].edge);
    }
    if (coreIds.length > 1) coreIds.sort((a, b) => a - b);
    const key = coreIds.join(',');
    let group = groups.get(key);
    if (group === undefined) {
      group = { nodes: [], rows: 0, largest: node };
      groups.set(key, group);
    }
    if (len > group.largest.entities.length) group.largest = node;
    group.nodes.push(node);
    group.rows += len;
  }

  // A tag splits a group when only some of its archetypes hold the tag. The tables of every
  // group a tag splits are weighed together.
  const split = new Map<TraitInstance, { tables: number; rows: number }>();
  for (const group of groups.values()) {
    const size = group.nodes.length;
    if (size === 1) continue;
    let tables = size;
    let rows = group.rows;
    let source: Archetype | undefined;
    // During setup one table can still hold most of the entities waiting for tags. If the
    // other tables are sparse, consider only them and the tags whose move leaves that table
    // untouched.
    const largest = group.largest.entities.length;
    if (rows >= size * 16 && rows - largest < (size - 1) * 16) {
      source = group.largest;
      tables--;
      rows -= largest;
    }
    const counts = new Map<TraitInstance, number>();
    for (let i = 0; i < size; i++) {
      const instances = group.nodes[i].instances;
      for (let j = 0; j < instances.length; j++) {
        const instance = instances[j];
        if (isMovableTag(instance) && (source === undefined || !instance.inArchetype[source.id])) {
          counts.set(instance, (counts.get(instance) ?? 0) + 1);
        }
      }
    }
    for (const [tag, count] of counts) {
      if (count === size) continue;
      let weight = split.get(tag);
      if (weight === undefined) split.set(tag, (weight = { tables: 0, rows: 0 }));
      weight.tables += tables;
      weight.rows += rows;
    }
  }
  const tags = new Set<TraitInstance>();
  for (const [tag, weight] of split) {
    if (weight.tables >= 8 && weight.rows < weight.tables * 16) tags.add(tag);
  }
  return tags;
}

/**
 * Moves every tag that splits the world's tables to sparse storage, regardless of who names or
 * walks it. A query that took whole tables keeps its tags there. No walk sees the intermediate
 * tables, so the queries are rebound once at the end. True when the world still holds rows.
 */
function reviewTagSplits(ctx: WorldContext): boolean {
  const retired: Archetype[] = [];
  let moved = false;
  let retry = false;
  for (const tag of findCombinatorialTags(ctx.archetypes.nodes)) {
    if (ctx.holdsInTables(ctx, tag)) continue;
    if (moveTrait(ctx, tag, 'sparse', true, retired)) retry = true;
    else moved = true;
  }
  if (moved) ctx.relocateQueries(ctx, retired);
  return retry;
}
