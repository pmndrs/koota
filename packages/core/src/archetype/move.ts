import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import {
  reconcileListedQueries,
  reconcileMovedQueries,
  reconcileTraitQueries,
} from '../query/reconciliation';
import { emit, notifyTraitAdded } from '../trait/hooks';
import { dropTraitMembership, holdTraitMembership, settleRemoval } from '../trait/membership';
import { getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { isArchetypeQuiet, isTraitQuiet, stepArchetype } from './graph';
import { getArchetype, getRow, moveRow, placeRow } from './rows';
import type { Archetype, ArchetypeGraph } from './types';

/** A move in one direction lists nothing for the other. */
export const NONE: never[] = [];

/**
 * Every change to the plain traits an entity holds happens in this file, in one order.
 *
 * 1. Remove hooks run while the entity still holds everything.
 * 2. Storage makes the new values, the row moves to the entity's new archetype when a table
 *    trait came or went, and the values are written into it.
 * 3. Membership changes. For a table trait the row has already recorded it.
 * 4. Queries are told. One that keeps a list takes the entity in or lets it go, and one a
 *    subscriber watches works out whether the entity entered or left.
 * 5. Add hooks run once the entity holds everything.
 *
 * moveEntity is the whole of it. The two functions after it are the same steps written out for
 * one trait, which is what most changes are. Relations, identifiers and machines keep their own
 * storage and hooks, so they take steps 3 and 4 alone from the functions at the end.
 */
export function moveEntity(
  ctx: WorldContext,
  entity: Entity,
  added: TraitInstance[],
  values: unknown[],
  removed: TraitInstance[]
) {
  const eid = getEntityId(entity);
  const graph = ctx.archetypes;

  for (let i = 0; i < removed.length; i++) emit(removed[i].removeSubscriptions, entity);

  const before = getArchetype(graph, entity);
  const after = findMoveTarget(graph, before, added, removed);
  moveRecords(ctx, graph, entity, eid, before, after, added, values, removed);
  // Table traits that nobody listens to have no query to tell and no hook to run. The row has
  // recorded them, so only their revisions advance.
  if (removed.length === 0 && isArchetypeQuiet(after) && splitsEvery(added)) {
    for (let i = 0; i < added.length; i++) added[i].version++;
    return;
  }
  settleMove(ctx, entity, eid, added, removed);
}

/** Steps 3 to 5 of a move that somebody listens to or that changes a trait stored by entity id. */
function settleMove(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  added: TraitInstance[],
  removed: TraitInstance[]
) {
  for (let i = 0; i < removed.length; i++) dropTraitMembership(entity, eid, removed[i]);
  for (let i = 0; i < added.length; i++) holdTraitMembership(entity, eid, added[i]);

  // A query without a list hears of the whole move once. The others hear of it trait by trait.
  reconcileMovedQueries(ctx, entity, added, removed);
  for (let i = 0; i < removed.length; i++) {
    reconcileListedQueries(ctx, entity, removed[i], 'remove');
    settleRemoval(eid, removed[i]);
  }
  for (let i = 0; i < added.length; i++) reconcileListedQueries(ctx, entity, added[i], 'add');

  for (let i = 0; i < added.length; i++) notifyTraitAdded(entity, added[i]);
}

/**
 * Step 2 of a move. Values are made before anything moves, since a factory may throw or spawn and
 * then nothing has changed. The row then moves once and the values are written into it. A trait
 * stored by entity id is written where it stands.
 */
function moveRecords(
  ctx: WorldContext,
  graph: ArchetypeGraph,
  entity: Entity,
  eid: number,
  from: Archetype,
  to: Archetype,
  added: TraitInstance[],
  values: unknown[],
  removed: TraitInstance[]
) {
  let records: unknown[] | undefined;
  for (let i = 0; i < added.length; i++) {
    const instance = added[i];
    const context = instance.trait[$internal];
    if (context.rowAccessors === undefined) context.add(ctx, eid, instance.store, values[i]);
    else (records ??= new Array<unknown>(added.length))[i] = context.rowAccessors.init(values[i]);
  }
  if (from !== to) {
    // With traits only added the old archetype's columns are the shared ones, with traits only
    // removed the new one's are, and with both they are searched for.
    const shared = removed.length === 0 ? from : added.length === 0 ? to : undefined;
    moveRow(graph, entity, eid, to, shared ?? from, shared === undefined);
  }
  if (records !== undefined) {
    const row = getRow(graph, eid);
    for (let i = 0; i < added.length; i++) {
      const instance = added[i];
      instance.trait[$internal].rowAccessors?.write?.(instance.store, to.id, row, records[i]);
    }
  }
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    instance.trait[$internal].remove(ctx, eid, instance.store);
  }
}

/**
 * The move that gives a new entity its first traits in one step. It applies when every trait is
 * one this world already knows, given no value or a plain one that can be stored as it is, and
 * nobody listens to any of them. Then no hook runs and no value can fail, so the entity goes
 * straight to its row. A table trait decides which archetype the row is in and a trait stored by
 * entity id is recorded once the row is there. Returns false, having changed nothing, when it
 * does not apply.
 */
export function placeWithTraits(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[]
): boolean {
  const graph = ctx.archetypes;
  let archetype = graph.root;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    let trait: Trait;
    if (typeof config === 'function') trait = config as Trait;
    else if (Array.isArray(config)) {
      const value = config[1];
      if (value !== undefined && typeof value !== 'object') return false;
      trait = config[0];
    } else return false;
    const context = trait[$internal];
    if (context.kind !== 'trait' || !context.direct) return false;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) return false;
    if (!instance.splits) {
      if (!isTraitQuiet(instance)) return false;
      continue;
    }
    // A trait named twice is added once.
    if ((archetype.words[instance.generationId] & instance.bitflag) !== 0) continue;
    archetype = stepArchetype(graph, archetype, instance);
  }
  if (!isArchetypeQuiet(archetype)) return false;

  const eid = getEntityId(entity);
  const row = placeRow(graph, archetype, entity, eid);
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    const trait = (typeof config === 'function' ? config : (config as [Trait, unknown])[0]) as Trait;
    // The first config of a trait wins, as it does the long way.
    let repeated = false;
    for (let j = 0; j < i && !repeated; j++) {
      const earlier = traits[j];
      repeated =
        (typeof earlier === 'function' ? earlier : (earlier as [Trait, unknown])[0]) === trait;
    }
    if (repeated) continue;
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    const value = typeof config === 'function' ? undefined : (config as [Trait, unknown])[1];
    const accessors = trait[$internal];
    if (accessors.rowAccessors === undefined) {
      accessors.add(ctx, eid, instance.store, value as never);
      holdTraitMembership(entity, eid, instance);
      continue;
    }
    const write = accessors.rowAccessors.write;
    if (write !== undefined) write(instance.store, archetype.id, row, value);
    instance.version++;
  }
  return true;
}

/** Whether every trait of a move is stored in tables, so the archetype answers for all of them. */
function splitsEvery(instances: TraitInstance[]): boolean {
  for (let i = 0; i < instances.length; i++) if (!instances[i].splits) return false;
  return true;
}

/** The archetype an entity reaches from one by gaining and losing traits. Only table traits lead away. */
function findMoveTarget(
  graph: ArchetypeGraph,
  from: Archetype,
  added: TraitInstance[],
  removed: TraitInstance[]
): Archetype {
  let to = from;
  for (let i = 0; i < removed.length; i++) {
    if (removed[i].splits) to = stepArchetype(graph, to, removed[i]);
  }
  for (let i = 0; i < added.length; i++) {
    if (added[i].splits) to = stepArchetype(graph, to, added[i]);
  }
  return to;
}

/** The move that adds one trait. There is nothing to remove, so it starts at step 2. */
export function addTraitToEntity(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
) {
  const eid = getEntityId(entity);
  const accessors = instance.trait[$internal];

  // A table trait is one edge of the archetype, which the row crosses.
  if (accessors.rowAccessors !== undefined) addRecord(ctx, entity, eid, instance, value);
  else accessors.add(ctx, eid, instance.store, value);
  holdTraitMembership(entity, eid, instance);

  reconcileTraitQueries(ctx, entity, instance, 'add');

  notifyTraitAdded(entity, instance);
}

/** Step 2 for one added table trait. */
function addRecord(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  instance: TraitInstance,
  value: unknown
) {
  const graph = ctx.archetypes;
  const accessors = instance.trait[$internal].rowAccessors!;
  // A tag stores nothing, so it has no record to make or write.
  const write = accessors.write;
  const record = write === undefined ? undefined : accessors.init(value);
  // The archetype the row leaves has every column the two share.
  const before = getArchetype(graph, entity);
  const after = stepArchetype(graph, before, instance);
  const row = moveRow(graph, entity, eid, after, before, false);
  if (write !== undefined) write(instance.store, after.id, row, record);
}

/** The move that removes one trait. There is nothing to add, so it ends at step 4. */
export function removeTraitFromEntity(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const eid = getEntityId(entity);
  const accessors = instance.trait[$internal];

  emit(instance.removeSubscriptions, entity);

  if (accessors.rowAccessors !== undefined) {
    // The archetype the row joins has every column the two share.
    const graph = ctx.archetypes;
    const after = stepArchetype(graph, getArchetype(graph, entity), instance);
    moveRow(graph, entity, eid, after, after, false);
  } else accessors.remove(ctx, eid, instance.store);
  dropTraitMembership(entity, eid, instance);

  reconcileTraitQueries(ctx, entity, instance, 'remove');
  settleRemoval(eid, instance);
}

/** Steps 3 and 4 for a trait the entity gains. These kinds are stored by entity id, so no row moves. */
export function grantTraitMembership(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  holdTraitMembership(entity, getEntityId(entity), instance);
  reconcileTraitQueries(ctx, entity, instance, 'add');
}

/** Steps 3 and 4 for a trait the entity loses. An entity that does not hold it is left alone. */
export function revokeTraitMembership(ctx: WorldContext, entity: Entity, trait: Trait): void {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  const mask = instance.masks[eid >>> 10][(eid & 1023) << 2];
  if ((mask & instance.bitflag) === 0) return;

  /* @cold */ if (assertsEnabled && trait[$internal].relation) {
    const targets = instance.relationTargets?.[eid >>> 10]?.[eid & 1023];
    if (typeof targets === 'number' || (targets !== undefined && targets.length > 0)) {
      throw new Error(
        `Koota: [RELATION_INDEX] Remove relation targets before removing their trait membership. Entity ${entity}, trait ${trait.id}.`
      );
    }
  }
  dropTraitMembership(entity, eid, instance);
  reconcileTraitQueries(ctx, entity, instance, 'remove');
}

/**
 * Step 3 for a machine transition, which swaps one state for another and gains or loses the
 * machine's own trait at its first and last state. The machine reconciles its queries itself,
 * since it reports both states as one event.
 */
export function swapTraitMembership(
  entity: Entity,
  before: TraitInstance | undefined,
  after: TraitInstance | undefined,
  gained: TraitInstance | undefined,
  lost: TraitInstance | undefined
) {
  const eid = getEntityId(entity);
  if (before !== undefined) dropTraitMembership(entity, eid, before);
  if (after !== undefined) holdTraitMembership(entity, eid, after);
  if (gained !== undefined) holdTraitMembership(entity, eid, gained);
  if (lost !== undefined) dropTraitMembership(entity, eid, lost);
}
