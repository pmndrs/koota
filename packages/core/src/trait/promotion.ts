/**
 * The trait domain owns which storage each trait uses. A trait starts in tables and declared
 * storage is kept. Otherwise this file moves the trait to whichever storage costs less for the
 * way it is used.
 *
 * 1. Storage is invisible. Nothing fails or changes its results because of a storage chosen
 *    here. A walk that wants another storage asks for it and still runs on the one it finds.
 * 2. One transition. Only moveTrait moves a trait, and only when every world that uses it is at
 *    rest. Any other code asks for a review, which waits for rest and is never dropped.
 * 3. One signal. A move ends with signalStorage, which advances the storage epoch and gives the
 *    trait a new storage key. Whatever is compiled or bound against a storage keeps one of the
 *    two. The queries of each world are told where its rows went.
 * 4. One decision. reviewWindow weighs what happened in a world since it last looked and says
 *    where each trait is wanted. A walk that needs the trait in the tables holds it there.
 *    Otherwise a trait moves once the other storage would have saved the price of the move.
 *    What happened long ago is forgotten, so a trait answers a change in how it is used after
 *    about as long whatever the age of the world.
 * 5. Bounded. Each time a trait has left the tables and come back, the price of its next moves
 *    doubles, so a trait cannot go back and forth.
 * 6. Rows move when the app moves them. Weighing reads counts and moves nothing. The move waits
 *    for the app's next structural change, or for the end of a system.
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
import type { Trait, TraitInstance } from './types';

/**
 * A trait starts in tables, on the assumption that an entity holds it for life. A live removal
 * proves otherwise, and each removal is counted. Each time the count doubles the world's storage
 * is reviewed, which is the only clock of a world that walks nothing. The review waits for the
 * change that counted the removal to finish.
 */
export function requestReview(ctx: WorldContext, instance: TraitInstance) {
  instance.reviewAt *= 2;
  runAtChange(ctx, reviewWindow);
}

/**
 * Asks for a trait's storage to be reviewed. A world where nothing holds a row reviews it at
 * once, so whoever asks finds the trait where it belongs. Any other reviews it as soon as it is
 * at rest.
 */
export function requestStorage(ctx: WorldContext, trait: Trait) {
  const context = trait[$internal] as WritableContext;
  if (!isMovable(context)) return;
  // One review per trait, so asking again while it waits adds nothing.
  const review = (context.review ??= () => reviewStorage(trait));
  if (holdsRows(ctx) || review() === true) runAtRest(ctx, review);
}

/**
 * Gives a trait the storage chosen for it. True when a world that uses the trait was not at
 * rest, so the review has to run again.
 */
export function reviewStorage(trait: Trait): boolean | void {
  const storage = chooseStorage(trait);
  if (storage !== trait[$internal].storage && !moveTrait(trait, storage)) return true;
}

/** A live walk that needs the trait in the tables decides alone. Otherwise the last review does. */
function chooseStorage(trait: Trait): TraitStorage {
  const context = trait[$internal];
  if (!isMovable(context)) return context.storage;
  for (let w = 0; w < context.worlds.length; w++) {
    const ctx = context.worlds[w].deref();
    const instance = ctx && getTraitInstance(ctx.traitInstances, trait);
    if (instance !== undefined && ctx!.weighRowWalks(ctx!, instance, 0, false).needsTable) {
      return 'table';
    }
  }
  return context.wants;
}

/**
 * Weighs every trait of a world on what happened since the last review and says where each is
 * wanted. A review ends a window. One comes when a query has been walked 64 times since the
 * last, or more times than that where a review costs much beside the walks, and when a trait's
 * count of removals doubles.
 *
 * The two storages are weighed in nanoseconds, as what storing the trait by entity id saved in
 * the window and what it cost. It saves the row a change of who holds the trait would move, and
 * the archetypes a walk of other traits would visit twice. It costs the walks that name the
 * trait a test of marks and a read by entity id.
 *
 * Each trait keeps a regret, the nanoseconds its other storage would have saved since the
 * current one last looked no worse. A window where the current storage was the cheaper one
 * takes regret away, down to none, so what happened long ago is forgotten. The trait is wanted
 * in the other storage once its regret has paid for the move, which is the rule of renting
 * until the rent equals the price. One window adds at most half the price, so a burst that does
 * not last moves nothing. A trait in the tables that nobody lost in the window gains none.
 *
 * A move costs 2.5 ms and 250 ns for each entity that holds the trait, as measured: the move
 * itself, and the frames after it in which every walk and change of the trait is compiled and
 * optimised again. The price doubles each time the trait has left the tables and come back.
 */
export function reviewWindow(ctx: WorldContext) {
  let weighed = 0;
  for (const trait of ctx.traits) {
    const context = trait[$internal] as WritableContext;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) continue;
    if (isMovable(context)) {
      const sparse = !instance.splits;
      const lost = sparse || instance.removes !== instance.seenRemoves;
      // A steady trait in the tables with no regret has nothing to weigh.
      if (lost || context.regret !== 0) {
        const weight = weighWorld(ctx, instance);
        weighed++;
        if (weight.needsTable) {
          context.regret = 0;
          context.wants = 'table';
        } else {
          const gain = sparse ? weight.cost - weight.saved : weight.saved - weight.cost;
          const price = (2_500_000 + 250 * weight.holders) * 2 ** Math.min(context.moves >> 1, 24);
          context.regret = Math.max(0, context.regret + Math.min(lost ? gain : 0, gain, price / 2));
          context.wants = context.regret < price ? context.storage : sparse ? 'table' : 'sparse';
        }
        if (context.wants !== context.storage) {
          runAtChange(ctx, (context.review ??= () => reviewStorage(trait)));
        }
      }
    }
    instance.seenRemoves = instance.removes;
    instance.seenMembership = instance.membership;
  }
  ctx.closeWalkWindow(ctx, weighed);
}

/**
 * What one world says a trait's two storages did in the window since its last review. Its
 * queries say what their walks saved and cost and whether one of them needs the trait in the
 * tables. A removal stands for a toggle, which moves a row out and back. For a trait stored by
 * entity id every change of who holds it counts as a row that would have moved, a spawn or a
 * destroy included, which leans towards leaving the trait where it is.
 */
function weighWorld(ctx: WorldContext, instance: TraitInstance) {
  const { generationId, bitflag, edge, splits } = instance;
  const isTag = instance.trait[$internal].type === 'tag';
  const graph = ctx.archetypes;
  const nodes = graph.nodes;
  // A trait already stored by entity id counts its holders in each archetype with its marks.
  const slot = splits || instance.marks === null ? -1 : instance.marks.slot;
  let rows = 0;
  let values = 0;
  let holders = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const length = node.entities.length;
    if (!splits) {
      // A holder can be on any row, so the move of an average row is weighed.
      rows += length;
      values += length * node.columns.columns.length;
      holders += slot === -1 ? length : node.markCounts[slot];
      continue;
    }
    if ((node.words[generationId] & bitflag) === 0) continue;
    holders += length;
    // An empty archetype counts the rows of its counterpart only once an entity has crossed.
    const without =
      length === 0
        ? node.edges[edge]
        : findWithoutArchetype(graph, node, generationId, bitflag, edge);
    const count = length + (without === undefined ? 0 : without.entities.length);
    rows += count;
    const carried =
      without !== undefined
        ? without.columns.columns.length
        : Math.max(0, node.columns.columns.length - (isTag ? 0 : 1));
    values += count * carried;
  }
  const walks = ctx.weighRowWalks(ctx, instance, 0, true);
  const removes = splits
    ? instance.removes - instance.seenRemoves
    : (instance.membership - instance.seenMembership) / 2;
  // A row move costs 12, 2.4 for each value it carries and 4 for each marked trait.
  const move = 12 + (2.4 * values) / Math.max(rows, 1) + 4 * graph.marked.length;
  return {
    saved: walks.saved + removes * 2 * move,
    cost: walks.cost,
    holders,
    needsTable: walks.needsTable,
  };
}

/**
 * Moves a trait between the tables and storage by entity id, in every world that uses it. Each
 * world must hold no rows, with no walk or hook open and no entity dying, since rows move and
 * every compiled reader of the trait is replaced. Nothing moves when one is not, and false is
 * returned. The values and what each entity holds stay as they are, so no hook runs and no query
 * gains or loses an entity.
 */
function moveTrait(trait: Trait, to: TraitStorage): boolean {
  const context = trait[$internal] as WritableContext;
  const worlds: WorldContext[] = [];
  for (let i = 0; i < context.worlds.length; i++) {
    const ctx = context.worlds[i].deref();
    if (ctx === undefined) continue;
    if (holdsRows(ctx) || ctx.archetypes.leavingId !== -1) return false;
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
      // Changes of who holds it are counted from here.
      instance.movedAt = instance.membership;
      instance.seenMembership = instance.membership;
      ctx.relocateQueries(ctx, retired);
    } else {
      // The changes of who held it while it was away are the removals they would have been.
      instance.removes += (instance.membership - instance.movedAt) >> 1;
      while (instance.reviewAt <= instance.removes) instance.reviewAt *= 2;
      instance.seenRemoves = instance.removes;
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
  }
  moveEntityAccess(trait, to === 'sparse');
  context.moves++;
  signalStorage(trait);
  return true;
}

/** Whether a trait is a tag in tables that the trait domain may move. */
function isMovableTag(instance: TraitInstance): boolean {
  const context = instance.trait[$internal];
  return instance.splits && context.type === 'tag' && isMovable(context);
}

/**
 * Reviews the world's archetype graph when archetype creation crosses a power-of-two threshold.
 * Tags no query names that combinatorially split entities sharing the same non-tag traits into
 * many tiny archetypes leave the tables early, before thousands of one-row archetypes accumulate.
 */
export function requestGraphFragmentationReview(ctx: WorldContext) {
  const graph = ctx.archetypes;
  // Advance immediately so further archetype creations inside the same scope do not re-trigger.
  graph.reviewNodes *= 2;
  runAtRest(ctx, () => {
    if (reviewTagSplits(graph.nodes, true)) return true;
    // Keep the review threshold low when a move collapsed the graph, or back off exponentially.
    graph.reviewNodes = Math.max(64, graph.nodes.length * 2);
  });
}

/**
 * Finds the movable tags that split populated archetypes sharing the same non-tag core into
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
      if (!isMovableTag(instances[j])) coreIds.push(instances[j].edge);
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
        if (isMovableTag(instance)) {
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

/**
 * Moves the tags that combinatorially fragment a group of archetypes out of the tables. This is
 * a second ground for a tag to leave them, weighed in the same terms. When archetypes are being
 * created (unqueriedOnly), only a tag no query names goes, so one that is named waits until its
 * walks are counted. When a query is walked, a tag no query names goes, and one that is named
 * must also split sparse archetypes and save its walks more than twice what it costs them. A
 * walk that needs the tag in tables keeps it there. A tag goes on this ground once, and after
 * that only what chooseStorage weighs moves it. True when a world was not at rest.
 */
export function reviewTagSplits(nodes: Archetype[], unqueriedOnly: boolean): boolean | void {
  const splitInfo = findCombinatorialTags(nodes, unqueriedOnly);
  for (const [trait, { splitCount, sparse }] of splitInfo) {
    const context = trait[$internal];
    if (context.storage !== 'table' || context.moves !== 0) continue;
    let cost = 0;
    let saved = 0;
    let named = false;
    let needed = false;
    for (let w = 0; w < context.worlds.length; w++) {
      const ctx = context.worlds[w].deref();
      const instance = ctx && getTraitInstance(ctx.traitInstances, trait);
      if (instance === undefined) continue;
      const walks = ctx!.weighRowWalks(ctx!, instance, unqueriedOnly ? 0 : splitCount, false);
      if (walks.needsTable) needed = true;
      if (walks.named) named = true;
      cost += walks.cost;
      saved += walks.saved;
    }
    if (needed) continue;
    if (unqueriedOnly ? !named : !named || (sparse && saved > 2 * cost)) {
      if (!moveTrait(trait, 'sparse')) return true;
    }
  }
}
