import { leaveTables } from '../archetype/merge';
import { runAtRest } from '../command/buffer';
import { sharedSpace } from '../archetype/space';
import { $internal } from '../internal';
import { revokeTableAccess } from '../storage/entity-access';
import { weighRowWalks } from '../query/archetypes';
import type { WorldContext } from '../world/types';
import { listeners } from './hooks';
import { holdTraitMembership } from './membership';
import { getTraitInstance } from './registry';
import { ensureSharedStore } from './shared-records';
import { applyStorage, type WritableContext } from './trait';
import type { Trait, TraitInstance } from './types';

/**
 * A trait starts in the tables, on the assumption that an entity holds it for life. An entity
 * that loses it while it lives proves otherwise, and each such removal is counted. When the count
 * reaches the next review, the trait's storage is weighed once the world is at rest.
 */
export function requestReview(ctx: WorldContext, instance: TraitInstance) {
  instance.reviewAt *= 2;
  const context = instance.trait[$internal];
  if (context.pinned || context.kind !== 'trait' || context.storage !== 'table') return;
  runAtRest(ctx, () => {
    if (earnsEntityStorage(ctx, instance)) promoteTrait(instance.trait);
  });
}

/**
 * Whether a table trait would cost less stored by entity id, by what the world has done so far.
 *
 * In a table a change moves a row with every value the entity keeps and every mark it has, and a
 * removal is half of a change that comes back. The trait also splits its entities over twice the archetypes, which
 * every walk of them goes through. By entity id a change moves nothing and the entities sit
 * together. A walk of rows that names the trait pays instead: it reads a bit for every row it
 * could match and finds its matches apart from one another.
 *
 * The trait leaves the tables only when its entities have changed it twice over and what the
 * changes cost is twice what those walks would, so a trait that is mostly walked stays where
 * walking is cheapest. The figures are nanoseconds as measured.
 */
function earnsEntityStorage(ctx: WorldContext, instance: TraitInstance): boolean {
  const { generationId, bitflag, edge } = instance;
  let rows = 0;
  let values = 0;
  const nodes = ctx.archetypes.nodes;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if ((node.words[generationId] & bitflag) === 0) continue;
    // The entities that hold the trait and those one change away from it.
    const without = node.edges[edge];
    const count = node.entities.length + (without === undefined ? 0 : without.entities.length);
    rows += count;
    values += count * (without === undefined ? 0 : without.columns.columns.length);
  }
  if (instance.removes < 2 * rows) return false;
  // A row move is 18, 6.5 for each value it carries and 4 for each trait whose marks go with it.
  const walks = weighRowWalks(ctx, instance, rows);
  const move = 18 + (6.5 * values) / Math.max(rows, 1) + 4 * ctx.archetypes.marked.length;
  const saved = walks.saved + instance.removes * 2 * move;
  const cost = walks.cost;
  return saved > 2 * cost;
}

/**
 * Moves a table trait to storage by entity id in every world that uses it. Each world must be at
 * rest, with no walk or scope open and no entity dying, since rows move and every compiled reader
 * of the trait is replaced. The world that asked is, and another that is not waits for the next
 * review. The values and what each entity holds stay as they are, so no hook runs and no query
 * gains or loses an entity.
 */
function promoteTrait(trait: Trait) {
  const context = trait[$internal] as WritableContext;
  // Another world's review may have moved it since this one was asked for.
  if (context.storage !== 'table') return;
  const worlds: WorldContext[] = [];
  for (let i = 0; i < context.worlds.length; i++) {
    const ctx = context.worlds[i].deref();
    if (ctx !== undefined) worlds.push(ctx);
  }
  for (let i = 0; i < worlds.length; i++) {
    if (worlds[i].deferDepth !== 0 || worlds[i].archetypes.leavingId !== -1) return;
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
    leaveTables(
      graph,
      instance,
      (eid) => read(ctx, eid, table as never),
      (eid, value) => {
        add(ctx, eid, store, value as never);
        holdTraitMembership(eid, instance);
      }
    );
    graph.space.tables.delete(trait.id);
  }
  // The trait's first reader, writer and list of archetypes stay on it. Emptied, they find no row
  // for any entity and go on to where the trait is stored now.
  revokeTableAccess(trait, tables);
  // What an archetype answers for its entities was worked out with the trait in the tables.
  listeners.revision++;
}
