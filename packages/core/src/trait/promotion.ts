/**
 * The trait domain owns which storage each trait uses. A trait starts in tables and declared
 * storage is kept. A shared space weighs reads against moves. An isolated space uses only
 * what the app asks its world to hold, so that observing the world has no effect on storage.
 *
 * 1. A move preserves membership and values and fires no hooks. Ordinary reads can request
 *    a review, but automatic moves wait for a structural change that moves rows.
 * 2. Only moveTrait moves a registered trait. No walk or hook may hold rows in any affected world.
 *    Only the world between commands or explicitly asking for tables may have a scope open.
 *    A blocked automatic review waits for another change. An explicit table request waits
 *    for the blocking scope to end.
 * 3. One signal. A move ends with signalStorage, which advances the storage epoch and gives the
 *    trait a new storage key. Whatever is compiled or bound against a storage keeps one of the
 *    two. The queries of each world are told where its rows went.
 * 4. A query that takes whole tables keeps its traits in tables for as long as it lives. Worlds
 *    with entity methods share a layout and their walks count toward storage choices. An
 *    isolated world uses its own removals, table fragmentation and whole-table queries. A walk,
 *    a count or a listener leaves nothing a storage choice reads, so it cannot change row order.
 * 5. To discourage repeated moves, each round trip doubles the margin required for the
 *    next automatic move, up to a fixed limit.
 *
 * Queries and views ask for reviews and follow the signal. Nothing here imports them.
 */
import { findWithoutArchetype } from '../archetype/graph';
import { enterTables, leaveTables } from '../archetype/merge';
import { ensureTraitTable, sharedSpace } from '../archetype/space';
import type { Archetype } from '../archetype/types';
import { holdsRows, runAtChange, runAtRest } from '../command/buffer';
import { $internal } from '../internal';
import { noop } from '../storage/accessors';
import { moveEntityAccess } from '../storage/entity-access';
import { dropColumns } from '../storage/table';
import type { TraitStorage } from '../storage/types';
import type { WorldContext } from '../world/types';
import { dropEntityMembership, holdTraitMembership } from './membership';
import { getTraitInstance } from './registry';
import { ensureSharedStore, releaseStorePages } from './shared-records';
import { applyStorage, isMovable, signalStorage, type WritableContext } from './trait';
import type { TraitInstance } from './types';

/**
 * A trait starts in tables, on the assumption that an entity holds it for life. A live removal
 * proves otherwise, and each removal is counted. The trait's storage is reviewed each time the
 * count doubles.
 */
export function requestReview(ctx: WorldContext, instance: TraitInstance) {
  while (instance.reviewAt <= instance.removes) instance.reviewAt *= 2;
  if (isMovable(instance.context)) runAtRest(ctx, automaticReview(instance));
}

/** A blocked automatic move needs a fresh row change in the world that asked for it. */
function automaticReview({ trait, context }: TraitInstance) {
  const storage = context as WritableContext;
  return (storage.review ??= function review(ctx) {
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance && reviewStorage(instance)) runAtChange(ctx, review);
  });
}

/** A whole-table query has already declared its need and checked for pinned sparse traits. */
export function requestTable(ctx: WorldContext, instance: TraitInstance) {
  return moveTrait(instance, 'table', { world: ctx });
}

/**
 * Asks for a trait's storage to be reviewed on what walks have shown. A walk is a read and a
 * read moves no rows, so a trait that belongs elsewhere moves at the app's next structural change.
 */
export function requestStorageAtChange(ctx: WorldContext, instance: TraitInstance) {
  const context = instance.context;
  if (!isMovable(context) || chooseStorage(instance) === context.storage) return;
  runAtChange(ctx, automaticReview(instance));
}

/**
 * Gives a trait the storage chosen for it. True when a world that uses the trait was not at
 * rest, so the review has to run again.
 */
export function reviewStorage(instance: TraitInstance): boolean | void {
  const storage = chooseStorage(instance);
  if (storage !== instance.context.storage && moveTrait(instance, storage)) return true;
}

/** What is known about a trait across its worlds. See weighWorld. */
type Weight = {
  saved: number;
  cost: number;
  removes: number;
  rows: number;
  merged: number;
  mergedRows: number;
  needsTable: boolean;
};

/**
 * The storage a trait should have, from everything known about it.
 *
 * A live walk that needs the trait in the tables decides alone.
 *
 * Otherwise the two storages are weighed in nanoseconds, as what storing the trait by entity id
 * saves and what it costs. It saves the row a change of who holds the trait would move, and the
 * archetypes a walk of other traits would visit twice. It costs the walks that name the trait a
 * test of marks and a read by entity id. The cheaper storage wins by a margin of two, which
 * doubles each time the trait has left the tables and come back.
 *
 * A trait leaves the tables only on a minimum of evidence, so setup that adds and removes it
 * once moves nothing: min(2 * rows, 512) removals, or for a tag at least 8 archetypes that it
 * splits into pairs of under 32 rows on average. It has no column, so no walk of rows reads it.
 */
function chooseStorage({ trait, context }: TraitInstance): TraitStorage {
  const storage = context.storage;
  if (!isMovable(context)) return storage;
  const weight: Weight = {
    saved: context.saved,
    cost: context.cost,
    removes: context.removes,
    rows: 0,
    merged: 0,
    mergedRows: 0,
    needsTable: false,
  };
  for (let w = 0; w < context.worlds.length; w++) {
    const ctx = context.worlds[w].deref();
    const instance = ctx && getTraitInstance(ctx.traitInstances, trait);
    if (instance !== undefined) weighWorld(ctx!, instance, weight);
  }
  if (weight.needsTable) return 'table';
  const { saved, cost, removes, merged } = weight;
  const margin = 2 << Math.min(context.moves >> 1, 24);
  if (storage === 'sparse') return cost > margin * saved ? 'table' : 'sparse';
  const floor = Math.min(2 * weight.rows, 512);
  const fragments = context.type === 'tag' && merged >= 8 && weight.mergedRows < merged * 32;
  if (removes >= floor || fragments) return saved > margin * cost ? 'sparse' : 'table';
  // The next review comes when the removals reach the minimum, where a doubled count may pass it.
  for (let w = 0; w < context.worlds.length; w++) {
    const ctx = context.worlds[w].deref();
    const instance = ctx && getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) continue;
    const at = Math.ceil(instance.removes + floor - removes);
    if (at < instance.reviewAt) instance.reviewAt = at;
  }
  return 'table';
}

/**
 * Adds what one world knows about a trait to a weight. Its queries say what their walks save and
 * cost and whether one of them needs the trait in the tables. A removal stands for a toggle,
 * which moves a row out and back. For a trait stored by entity id every change of who holds it
 * since it left the tables counts as a row that would have moved, a spawn or a destroy included,
 * which leans towards leaving the trait where it is.
 */
function weighWorld(ctx: WorldContext, instance: TraitInstance, weight: Weight) {
  const { generationId, bitflag, edge, splits } = instance;
  const isTag = instance.context.type === 'tag';
  const graph = ctx.archetypes;
  const nodes = graph.nodes;
  let rows = 0;
  let values = 0;
  let merged = 0;
  let mergedRows = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const length = node.entities.length;
    if (!splits) {
      // A holder can be on any row, so the move of an average row is weighed.
      rows += length;
      values += length * node.columns.columns.length;
      continue;
    }
    if ((node.words[generationId] & bitflag) === 0) continue;
    const without = findWithoutArchetype(graph, node, generationId, bitflag, edge);
    const withoutLength = without === undefined ? 0 : without.entities.length;
    const count = length + withoutLength;
    if (length !== 0 && withoutLength !== 0) {
      merged++;
      mergedRows += count;
    }
    rows += count;
    const carried =
      without !== undefined
        ? without.columns.columns.length
        : Math.max(0, node.columns.columns.length - (isTag ? 0 : 1));
    values += count * carried;
  }
  const removes = instance.removes + (splits ? 0 : (instance.membership - instance.movedAt) / 2);
  // Both query walks and mark columns depend on which readers have visited the world. A query
  // that takes whole tables is a request the world keeps, so it counts in every space.
  const shared = graph.space === sharedSpace;
  weight.saved += removes * 2 * weighRowMove(values, rows, shared ? graph.marked.length : 0);
  const walks = ctx.weighRowWalks(ctx, instance, 0);
  if (shared) {
    weight.saved += walks.saved;
    weight.cost += walks.cost;
  }
  if (walks.needsTable) weight.needsTable = true;
  weight.removes += removes;
  weight.rows += rows;
  if (merged > weight.merged) {
    weight.merged = merged;
    weight.mergedRows = mergedRows;
  }
}

/** What a row move costs: 18, 6.5 for each value column it carries and 4 for each marked trait. */
function weighRowMove(values: number, rows: number, marked: number): number {
  return 18 + (6.5 * values) / Math.max(rows, 1) + 4 * marked;
}

/**
 * Keeps what a world learned about its traits when the world is reset or destroyed, on the
 * traits themselves. A trait keeps its storage past the world, so it keeps the evidence for it.
 * A trait that never left an entity of the world has none.
 */
export function keepEvidence(ctx: WorldContext) {
  if (ctx.archetypes.space !== sharedSpace) return;
  for (const trait of ctx.traits) {
    const context = trait[$internal] as WritableContext;
    if (!isMovable(context)) continue;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined || (instance.splits && instance.removes === 0)) continue;
    const weight: Weight = {
      saved: 0,
      cost: 0,
      removes: 0,
      rows: 0,
      merged: 0,
      mergedRows: 0,
      needsTable: false,
    };
    weighWorld(ctx, instance, weight);
    context.saved += weight.saved;
    context.cost += weight.cost;
    context.removes += weight.removes;
  }
}

/**
 * Moves a trait in every world that shares the source's storage context. Each
 * world must hold no rows, with no walk or hook open and no entity dying, since rows move and
 * every compiled reader of the trait is replaced. Return the first world blocking the move
 * before touching any of them. A group of tags leaving together collects the retired tables
 * and updates the queries of each world once.
 */
function moveTrait(
  source: TraitInstance,
  to: TraitStorage,
  scope?: { world: WorldContext; retired?: Map<WorldContext, Archetype[]> }
): WorldContext | undefined {
  const { trait } = source;
  const context = source.context as WritableContext;
  const worlds: WorldContext[] = [];
  for (let i = 0; i < context.worlds.length; i++) {
    const ctx = context.worlds[i].deref();
    if (ctx === undefined) continue;
    // Another world's defer can be a loop over raw table columns.
    if (ctx.archetypes.leavingId !== -1 || holdsRows(ctx)) return ctx;
    if (ctx.scopeDepth !== 0 && ctx !== scope?.world) return ctx;
    worlds.push(ctx);
  }
  // A value is read with the accessors of the storage it leaves and written with those of the
  // storage it joins.
  const { get, remove } = context;
  applyStorage(trait, context, to);
  const add = context.add;
  const write = context.rowAccessors?.write;
  for (let i = 0; i < worlds.length; i++) {
    const ctx = worlds[i];
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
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
      // Changes of who holds it are counted from here.
      instance.movedAt = instance.membership;
      const retiredByWorld = scope?.retired;
      if (retiredByWorld === undefined) ctx.relocateQueries(ctx, retired);
      else {
        const list = retiredByWorld.get(ctx);
        if (list === undefined) retiredByWorld.set(ctx, retired);
        else for (let j = 0; j < retired.length; j++) list.push(retired[j]);
      }
    } else {
      // The changes of who held it while it was away are the removals they would have been.
      instance.removes += (instance.membership - instance.movedAt) >> 1;
      while (instance.reviewAt <= instance.removes) instance.reviewAt *= 2;
      instance.splits = true;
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
      if (from === context.sharedStore) releaseStorePages(from, ctx.entityIndex.ownedPages);
      ctx.relocateQueries(ctx, []);
    }
    // A storage move changes table revisions, but only an app change can wake a review.
    // New destinations can themselves cross the graph threshold.
    if (ctx.changeMark === revision) ctx.changeMark = graph.revision;
    if (pending === undefined && ctx.pendingGraphReview !== undefined) {
      ctx.pendingGraphReview = undefined;
      runAtChange(ctx, reviewGraphFragmentation);
    }
  }
  if (context === trait[$internal]) moveEntityAccess(trait, to === 'sparse');
  context.moves++;
  signalStorage(context);
}

/** Whether a trait is a tag in tables that the trait domain may move. */
export function isMovableTag(instance: TraitInstance): boolean {
  const context = instance.context;
  return instance.splits && context.type === 'tag' && isMovable(context);
}

/**
 * Check for fragmentation as the graph doubles. A single walk can queue enough tag additions
 * to create thousands of tables, so the command log checks between commands.
 */
export function requestGraphFragmentationReview(ctx: WorldContext) {
  ctx.archetypes.reviewNodes *= 2;
  ctx.pendingGraphReview = reviewGraphFragmentation;
  ctx.unsettled = true;
}

function reviewGraphFragmentation(ctx: WorldContext) {
  const graph = ctx.archetypes;
  if (reviewTagSplits(graph.nodes, ctx)) return true;
  // Keep the review threshold low when a move collapsed the graph, or back off exponentially.
  graph.reviewNodes = Math.max(64, graph.nodes.length * 2);
}

/**
 * Finds the movable tags that split populated archetypes sharing the same non-tag core into
 * sparsely populated groups (>= 8 archetypes, average < 16 rows per archetype). A tag held by
 * every archetype in a group does not split it and is excluded.
 */
function findCombinatorialTags(
  nodes: Archetype[],
  sparseOnly: boolean
): Map<TraitInstance, { splitCount: number; sparse: boolean }> {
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

  const splitInfo = new Map<TraitInstance, { splitCount: number; sparse: boolean }>();
  for (const group of groups.values()) {
    const groupSize = group.nodes.length;
    if (groupSize < 8) continue;
    const isSparse = group.rows < groupSize * 16;
    let source: Archetype | undefined;
    if (sparseOnly && !isSparse) {
      // During setup one table can still hold most of the entities waiting for tags. If the
      // other tables are sparse, consider only tags whose move leaves that table untouched.
      source = group.largest;
      if (group.rows - source.entities.length >= (groupSize - 1) * 16) continue;
    }
    const counts = new Map<TraitInstance, number>();
    for (let i = 0; i < groupSize; i++) {
      const instances = group.nodes[i].instances;
      for (let j = 0; j < instances.length; j++) {
        const instance = instances[j];
        if (isMovableTag(instance) && (source === undefined || !instance.inArchetype[source.id])) {
          counts.set(instance, (counts.get(instance) ?? 0) + 1);
        }
      }
    }
    for (const [tag, count] of counts) {
      if (count < groupSize) {
        const prev = splitInfo.get(tag);
        if (prev === undefined) splitInfo.set(tag, { splitCount: count, sparse: isSparse });
        else {
          prev.splitCount += count;
          if (isSparse) prev.sparse = true;
        }
      }
    }
  }
  return splitInfo;
}

/**
 * A query that takes whole tables keeps its tags there. An isolated world moves every other tag
 * that splits its tables, regardless of who names or walks it.
 * In a shared space, prefer moving tags no query names. A registered filter may soon be walked,
 * so it moves only if the remaining tables are still fragmented and no walk uses it yet.
 * Later reviews weigh the walks a move saves against those it slows down. True when a world
 * still holds rows.
 */
export function reviewTagSplits(nodes: Archetype[], creating?: WorldContext): boolean | void {
  const splitInfo = findCombinatorialTags(nodes, creating !== undefined);
  if (splitInfo.size === 0) return;
  const isolated = creating !== undefined && creating.archetypes.space !== sharedSpace;
  const candidates: TraitInstance[] = [];
  const unwalked: TraitInstance[] = [];
  for (const [tag, { splitCount, sparse }] of splitInfo) {
    const context = tag.context;
    if (context.storage !== 'table' || context.moves !== 0) continue;
    let cost = 0;
    let saved = 0;
    let named = false;
    let needed = false;
    for (let w = 0; w < context.worlds.length; w++) {
      const ctx = context.worlds[w].deref();
      const instance = ctx && getTraitInstance(ctx.traitInstances, tag.trait);
      if (instance === undefined) continue;
      const walks = ctx!.weighRowWalks(ctx!, instance, creating ? 0 : splitCount);
      if (walks.needsTable || (creating && !isolated && walks.walked)) {
        needed = true;
        break;
      }
      if (walks.named) named = true;
      cost += walks.cost;
      saved += walks.saved;
    }
    if (needed) continue;
    if (creating) {
      if (isolated || !named) candidates.push(tag);
      else unwalked.push(tag);
    } else if (!named || (sparse && saved > 2 * cost)) {
      if (moveTrait(tag, 'sparse')) return true;
    }
  }
  if (!creating || (candidates.length === 0 && unwalked.length === 0)) return;

  // No walk sees the intermediate tables. Rebind each world's queries once at the end.
  const batch = { world: creating, retired: new Map<WorldContext, Archetype[]>() };
  let retry = false;
  for (const tag of candidates) {
    if (moveTrait(tag, 'sparse', batch)) retry = true;
  }
  if (unwalked.length !== 0) {
    const remaining = candidates.length === 0 ? splitInfo : findCombinatorialTags(nodes, true);
    for (const tag of unwalked) {
      if (remaining.has(tag) && moveTrait(tag, 'sparse', batch)) retry = true;
    }
  }
  for (const [ctx, tables] of batch.retired) ctx.relocateQueries(ctx, tables);
  return retry;
}
