import { findWithoutArchetype } from '../archetype/graph';
import { leaveTables } from '../archetype/merge';
import { sharedSpace } from '../archetype/space';
import type { Archetype } from '../archetype/types';
import { runAtRest } from '../command/buffer';
import { $internal } from '../internal';
import { rebindQueryGets, releaseQueryTables, weighRowWalks } from '../query/archetypes';
import type { QueryInstance } from '../query/types';
import { revokeTableAccess } from '../storage/entity-access';
import type { WorldContext } from '../world/types';
import { holdTraitMembership } from './membership';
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
 * Reviews the tags that split a frequently walked query into many sparsely populated archetypes,
 * even when they are never removed. Only a tag is moved on that ground. It has no column, so no
 * walk of rows reads it, where a data trait that left its table would leave an eachRow over it
 * and another table trait with no row the two share.
 */
export function requestFragmentationReview(ctx: WorldContext, query: QueryInstance) {
  query.reviewWalks *= 2;
  if (query.nodes === null || query.nodes.length < 16) return;
  runAtRest(ctx, () => {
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
    // A row move is 18, 6.5 for each carried value column and 4 for each marked trait.
    const move = 18 + (6.5 * values) / Math.max(rows, 1) + 4 * graph.marked.length;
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
 * Moves a table trait to storage by entity id in every world that uses it. Each world must be at
 * rest, with no walk or scope open and no entity dying, since rows move and every compiled reader
 * of the trait is replaced. The world that asked is, and another that is not waits for the next
 * review. The values and what each entity holds stay as they are, so no hook runs and no query
 * gains or loses an entity.
 */
function promoteTrait(trait: Trait): boolean | void {
  const context = trait[$internal] as WritableContext;
  // Another world's review may have moved it since this one was asked for.
  if (context.storage !== 'table') return;
  const worlds: WorldContext[] = [];
  for (let i = 0; i < context.worlds.length; i++) {
    const ctx = context.worlds[i].deref();
    if (ctx !== undefined) worlds.push(ctx);
  }
  for (let i = 0; i < worlds.length; i++) {
    if (worlds[i].deferDepth !== 0 || worlds[i].archetypes.leavingId !== -1) return true;
  }
  const read = context.get;
  const tables = worlds.map((ctx) => getTraitInstance(ctx.traitInstances, trait)!.store);
  applyStorage(trait, context, 'sparse');
  const add = context.add;
  for (let i = 0; i < worlds.length; i++) {
    const ctx = worlds[i];
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    const graph = ctx.archetypes;
    const table = tables[i];
    const store =
      graph.space === sharedSpace ? (ensureSharedStore(trait) as never) : context.createStore();
    instance.splits = false;
    instance.store = store;
    instance.inArchetype = [];
    const retired = leaveTables(
      graph,
      instance,
      (eid) => read(ctx, eid, table as never),
      (eid, value) => {
        add(ctx, eid, store, value as never);
        holdTraitMembership(eid, instance);
      }
    );
    releaseQueryTables(ctx, retired);
    rebindQueryGets(ctx, instance);
    graph.space.tables.delete(trait.id);
  }
  // The trait's first reader, writer and list of archetypes stay on it. Emptied, they find no row
  // for any entity and go on to where the trait is stored now.
  revokeTableAccess(trait, tables);
}
