import { findWithoutArchetype } from '../archetype/graph';
import { enterTables, leaveTables } from '../archetype/merge';
import { ensureTraitTable, sharedSpace } from '../archetype/space';
import type { Archetype } from '../archetype/types';
import { runAtRest } from '../command/buffer';
import { $internal } from '../internal';
import { releaseQueryTables, weighRowWalks } from '../query/archetypes';
import type { QueryInstance } from '../query/types';
import { noop } from '../storage/accessors';
import { revokeEntityAccess } from '../storage/entity-access';
import { dropColumns } from '../storage/table';
import type { TraitStorage } from '../storage/types';
import type { WorldContext } from '../world/types';
import { dropEntityMembership, holdTraitMembership } from './membership';
import { getTraitInstance } from './registry';
import { ensureSharedStore } from './shared-records';
import { applyStorage, type WritableContext } from './trait';
import type { Trait, TraitInstance } from './types';

/**
 * A trait starts in tables, on the assumption that an entity holds it for life. A live removal
 * proves otherwise, and each removal is counted. When the count reaches the next review, the
 * trait's storage is weighed across all live worlds once the world is at rest.
 */
export function requestReview(ctx: WorldContext, instance: TraitInstance) {
  instance.reviewAt *= 2;
  const context = instance.trait[$internal];
  if (context.pinned || context.kind !== 'trait' || context.storage !== 'table') return;
  runAtRest(ctx, () => {
    const needed = weighEntityStorage(instance.trait, false);
    if (needed === 0) return promoteTrait(instance.trait);
    if (needed > instance.removes && needed < instance.reviewAt) instance.reviewAt = needed;
  });
}

/**
 * Reviews what a query's walks say about storage, each time their count doubles.
 *
 * A trait a review moved out is weighed again when a query that names it is walked. The review
 * that moved it could only count the walks made until then, so a query first walked afterwards
 * was never in the sum. A trait whose walks now outweigh what the move saves comes back for good.
 *
 * The tags that split a frequently walked query into many sparsely populated archetypes are
 * reviewed too, even when they are never removed. Only a tag is moved on that ground. It has no
 * column, so no walk of rows reads it, where a data trait that left its table would leave an
 * eachRow over it and another table trait with no row the two share.
 */
export function requestWalkReview(ctx: WorldContext, query: QueryInstance) {
  query.reviewWalks *= 2;
  const named = query.traitInstances;
  const fragmented = query.nodes !== null && query.nodes.length >= 16;
  if (!fragmented && !named.some((instance) => isMovedOut(instance.trait))) return;
  runAtRest(ctx, () => {
    for (let i = 0; i < named.length; i++) {
      const trait = named[i].trait;
      // A world in the middle of a walk cannot move its rows, so the review is run again.
      if (isMovedOut(trait) && earnsTables(trait) && !keepTraitInTables(trait)) return true;
    }
    const nodes = query.nodes;
    if (nodes === null || nodes.length < 16) return;
    const tags: Trait[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.entities.length === 0) continue;
      const instances = node.instances;
      for (let j = 0; j < instances.length; j++) {
        const instance = instances[j];
        const trait = instance.trait;
        const traitCtx = trait[$internal];
        if (
          instance.splits &&
          traitCtx.type === 'tag' &&
          traitCtx.kind === 'trait' &&
          !traitCtx.pinned &&
          !tags.includes(trait)
        ) {
          tags.push(trait);
        }
      }
    }
    for (let i = 0; i < tags.length; i++) {
      // A world in the middle of a walk cannot move its rows, so the review is run again.
      if (weighEntityStorage(tags[i], true) === 0 && promoteTrait(tags[i])) return true;
      if (query.nodes === null || query.nodes.length < 16) return;
    }
    if (query.nodes !== null && query.nodes.length >= 16) {
      return promoteCombinatorialTags(query.nodes, false);
    }
  });
}

/**
 * Reviews the world's archetype graph when archetype creation crosses a power-of-two threshold.
 * Unqueried tags that combinatorially split entities sharing the same non-tag traits into many
 * tiny archetypes promote early, before thousands of one-row archetypes accumulate.
 */
export function requestGraphFragmentationReview(ctx: WorldContext) {
  const graph = ctx.archetypes;
  // Advance immediately so further archetype creations inside the same scope do not re-trigger.
  graph.reviewNodes *= 2;
  runAtRest(ctx, () => {
    const deferred = promoteCombinatorialTags(graph.nodes, true);
    if (deferred) return true;
    // Keep the review threshold low when promotion collapsed the graph, or back off exponentially.
    graph.reviewNodes = Math.max(64, graph.nodes.length * 2);
  });
}

/**
 * Finds unpinned table tags that split populated archetypes sharing the same non-tag core into
 * sparsely populated groups (>= 8 archetypes, average < 16 rows per archetype). A tag held by
 * every archetype in a group does not split it and is excluded.
 */
function findCombinatorialTags(
  nodes: Archetype[],
  sparseOnly: boolean
): Map<Trait, { splitCount: number; sparse: boolean }> {
  const groups = new Map<string, { nodes: Archetype[]; rows: number }>();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const len = node.entities.length;
    if (len === 0) continue;
    const instances = node.instances;
    const coreIds: number[] = [];
    for (let j = 0; j < instances.length; j++) {
      const traitCtx = instances[j].trait[$internal];
      if (traitCtx.type !== 'tag' || traitCtx.kind !== 'trait' || traitCtx.pinned) {
        coreIds.push(instances[j].edge);
      }
    }
    if (coreIds.length > 1) coreIds.sort((a, b) => a - b);
    const key = coreIds.join(',');
    let group = groups.get(key);
    if (group === undefined) {
      group = { nodes: [], rows: 0 };
      groups.set(key, group);
    }
    group.nodes.push(node);
    group.rows += len;
  }

  const splitInfo = new Map<Trait, { splitCount: number; sparse: boolean }>();
  for (const group of groups.values()) {
    const groupSize = group.nodes.length;
    const isSparse = group.rows < groupSize * 16;
    if (groupSize < 8 || (sparseOnly && !isSparse)) continue;
    const counts = new Map<Trait, number>();
    for (let i = 0; i < groupSize; i++) {
      const instances = group.nodes[i].instances;
      for (let j = 0; j < instances.length; j++) {
        const instance = instances[j];
        const traitCtx = instance.trait[$internal];
        if (
          instance.splits &&
          traitCtx.type === 'tag' &&
          traitCtx.kind === 'trait' &&
          !traitCtx.pinned
        ) {
          counts.set(instance.trait, (counts.get(instance.trait) ?? 0) + 1);
        }
      }
    }
    for (const [trait, count] of counts) {
      if (count < groupSize) {
        const prev = splitInfo.get(trait);
        if (prev === undefined) splitInfo.set(trait, { splitCount: count, sparse: isSparse });
        else {
          prev.splitCount += count;
          if (isSparse) prev.sparse = true;
        }
      }
    }
  }
  return splitInfo;
}

/** Checks whether any live world references the tag in a query. */
function isTagReferencedByQuery(ctx: WorldContext, instance: TraitInstance): boolean {
  if (instance.queries.length !== 0) return true;
  for (const query of ctx.queriesHashMap.values()) {
    if (query.traitInstances.includes(instance)) return true;
  }
  return false;
}

/**
 * Promotes tags identified as combinatorially fragmenting a non-tag core group. On the
 * creation-time trigger (unqueriedOnly = true), only tags referenced by no query promote so
 * queried tags wait until walk counts are known. On the walk-time trigger, unqueried splitting
 * tags promote unconditionally while queried tags must also split sparse archetypes and save
 * more than twice their walk cost.
 */
function promoteCombinatorialTags(nodes: Archetype[], unqueriedOnly: boolean): boolean | void {
  const splitInfo = findCombinatorialTags(nodes, unqueriedOnly);
  if (splitInfo.size === 0) return;
  for (const [trait, { splitCount, sparse }] of splitInfo) {
    const context = trait[$internal];
    if (context.pinned || context.kind !== 'trait' || context.storage !== 'table') continue;
    let totalCost = 0;
    let totalSaved = 0;
    let queried = false;
    for (let w = 0; w < context.worlds.length; w++) {
      const worldCtx = context.worlds[w].deref();
      if (worldCtx === undefined) continue;
      const instance = getTraitInstance(worldCtx.traitInstances, trait);
      if (instance === undefined || !instance.splits) continue;
      if (isTagReferencedByQuery(worldCtx, instance)) queried = true;
      const walks = weighRowWalks(worldCtx, instance);
      if (walks.cost === Infinity) {
        totalCost = Infinity;
        break;
      }
      totalCost += walks.cost;
      totalSaved += walks.saved;
      if (!unqueriedOnly) {
        for (const q of worldCtx.queriesHashMap.values()) {
          if (q.walks !== 0 && q.nodes !== null && !q.traitInstances.includes(instance)) {
            totalSaved += q.walks * 6 * splitCount;
          }
        }
      }
    }
    if (totalCost === Infinity) continue;
    if (unqueriedOnly ? !queried : !queried || (sparse && totalSaved > 2 * totalCost)) {
      if (promoteTrait(trait)) return true;
    }
  }
}

/** What a row move costs: 18, 6.5 for each value column it carries and 4 for each marked trait. */
function weighRowMove(values: number, rows: number, marked: number): number {
  return 18 + (6.5 * values) / Math.max(rows, 1) + 4 * marked;
}

/**
 * Weighs whether a table trait earns sparse storage across all live worlds. Returns 0 when it
 * should promote, a positive removal count when it only needs more churn observations, or -1
 * when table storage wins (or a multi-trait table eachRow vetoes promotion).
 *
 * One cost model governs both triggers (churn and fragmentation):
 * - Churn: a removal represents half of a toggle that moves a row with all carried data columns
 *   and marks. Promotion requires enough churn observations (min(2 * rows, 512)) to avoid reacting
 *   to one-off setup.
 * - Fragmentation: splitting entities across many sparsely populated archetypes (< 16 rows per
 *   split archetype on average, >= 8 merged pairs) slows walks of other traits.
 *
 * Promotion proceeds only when total estimated savings exceed twice the walk cost across all live
 * worlds and no live world depends on the trait in a multi-trait table eachRow.
 */
function weighEntityStorage(trait: Trait, fragmented: boolean): number {
  const context = trait[$internal];
  if (context.pinned || context.kind !== 'trait' || context.storage !== 'table') return -1;
  const isTag = context.type === 'tag';
  let totalSaved = 0;
  let totalCost = 0;
  let totalRows = 0;
  let totalRemoves = 0;
  let maxMerged = 0;
  let maxMergedRows = 0;

  for (let w = 0; w < context.worlds.length; w++) {
    const ctx = context.worlds[w].deref();
    if (ctx === undefined) continue;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined || !instance.splits) continue;
    const { generationId, bitflag, edge } = instance;
    const graph = ctx.archetypes;
    const nodes = graph.nodes;
    let rows = 0;
    let values = 0;
    let merged = 0;
    let mergedRows = 0;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if ((node.words[generationId] & bitflag) === 0) continue;
      const without = findWithoutArchetype(graph, node, generationId, bitflag, edge);
      const withoutLen = without === undefined ? 0 : without.entities.length;
      const count = node.entities.length + withoutLen;
      if (node.entities.length !== 0 && withoutLen !== 0) {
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
    const walks = weighRowWalks(ctx, instance);
    if (walks.cost === Infinity) return -1;
    const move = weighRowMove(values, rows, graph.marked.length);
    totalSaved += walks.saved + instance.removes * 2 * move;
    totalCost += walks.cost;
    totalRows += rows;
    totalRemoves += instance.removes;
    if (merged > maxMerged) {
      maxMerged = merged;
      maxMergedRows = mergedRows;
    }
  }

  if (fragmented) {
    if (maxMerged < 8 || maxMergedRows >= maxMerged * 32) return -1;
  } else {
    const minRemoves = Math.min(2 * totalRows, 512);
    if (totalRemoves < minRemoves) return minRemoves;
  }
  return totalSaved > 2 * totalCost ? 0 : -1;
}

/**
 * Whether a review moved the trait out of the tables. Only then is a plain trait stored by
 * entity id with no declaration.
 */
function isMovedOut(trait: Trait): boolean {
  const context = trait[$internal];
  return context.storage === 'sparse' && !context.pinned && context.machine === undefined;
}

/**
 * Weighs a trait a review moved out again, across all live worlds and with every walk counted
 * since. The sums are those of the move out, read the other way: the trait earns its place in
 * the tables back when the walks that name it cost more than twice what the move saves. Every
 * change of who holds it since the move counts as a row that would have moved, a spawn or a
 * destroy included, which leans towards leaving the trait where it is.
 */
function earnsTables(trait: Trait): boolean {
  const context = trait[$internal];
  let saved = 0;
  let cost = 0;
  for (let w = 0; w < context.worlds.length; w++) {
    const ctx = context.worlds[w].deref();
    if (ctx === undefined) continue;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) continue;
    const graph = ctx.archetypes;
    let rows = 0;
    let values = 0;
    for (let i = 0; i < graph.nodes.length; i++) {
      const node = graph.nodes[i];
      rows += node.entities.length;
      values += node.entities.length * node.columns.columns.length;
    }
    const walks = weighRowWalks(ctx, instance);
    const changes = instance.removes * 2 + instance.membership - instance.movedAt;
    saved += walks.saved + changes * weighRowMove(values, rows, graph.marked.length);
    cost += walks.cost;
  }
  return cost > 2 * saved;
}

/**
 * Moves a plain trait between the tables and storage by entity id, in every world that uses it.
 * A review moves a trait out and a walk of whole tables brings it back for good, so a trait moves
 * at most twice. Each world must be at rest, with no walk or scope open and no entity dying, since
 * rows move and every compiled reader of the trait is replaced. Nothing moves when one is not,
 * and false is returned. The values and what each entity holds stay as they are, so no hook runs
 * and no query gains or loses an entity.
 */
function moveTrait(trait: Trait, to: TraitStorage): boolean {
  const context = trait[$internal] as WritableContext;
  const worlds: WorldContext[] = [];
  for (let i = 0; i < context.worlds.length; i++) {
    const ctx = context.worlds[i].deref();
    if (ctx === undefined) continue;
    if (ctx.deferDepth !== 0 || ctx.archetypes.leavingId !== -1) return false;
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
    const from = instance.store;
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
      // Changes of who holds it are counted from here when it is weighed again.
      instance.movedAt = instance.membership;
      releaseQueryTables(ctx, retired);
    } else {
      instance.splits = true;
      instance.store = table.store as never;
      instance.inArchetype = table.inArchetype;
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
      // Every mark went with the membership it followed. The column stays, empty.
      instance.marks = null;
    }
  }
  if (to === 'table') {
    // Nothing is kept by entity id any more, in the store those worlds shared or through the trait.
    context.sharedStore = undefined;
    revokeEntityAccess(trait);
  }
  return true;
}

/** Moves a table trait out for a review. True when a world was not at rest, so it is asked again. */
function promoteTrait(trait: Trait): boolean | void {
  // Another world's review may have moved it since this one was asked for.
  if (trait[$internal].storage === 'table' && !moveTrait(trait, 'sparse')) return true;
}

/**
 * Keeps a trait in tables for good, as setStorage does before a world uses it. A walk of whole
 * tables asks for this of every trait its query names, since a trait that left the tables would
 * leave it rows to pick out. A trait a review has moved out is brought back first, and one asked
 * for while a world is not at rest is left where it is until it is asked for again. Returns
 * whether the trait is in tables.
 */
export function keepTraitInTables(trait: Trait): boolean {
  const context = trait[$internal] as WritableContext;
  // A declared storage is final, and a machine stores its states by entity id itself.
  if (context.pinned || context.machine !== undefined) return context.storage === 'table';
  if (context.storage !== 'table' && !moveTrait(trait, 'table')) return false;
  return (context.pinned = true);
}
