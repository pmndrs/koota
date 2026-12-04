import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import {
  reconcileListedQueries,
  reconcileMovedQueries,
  reconcileTraitQueries,
} from '../query/reconciliation';
import { emit, emitTraitAdded } from '../trait/hooks';
import {
  dropEntityMembership,
  dropTableMembership,
  dropTraitMembership,
  holdEntityMembership,
  holdTraitMembership,
  holdsTrait,
  settleRemoval,
} from '../trait/membership';
import { requestReview } from '../trait/promotion';
import { getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  dropRemnantById,
  ensureRemnantCarry,
  gainRemnantById,
  readLostValue,
  recordRemnant,
  refreshRemnantReaders,
} from '../trait/remnant';
import { isArchetypeQuiet, isTraitQuiet, stepArchetype } from './graph';
import { ensureRowFill, giveRowValue } from '../storage/table';
import { getArchetype, getRow, moveRow, moveRowCarrying, placeRow } from './rows';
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
    if (ctx.remnantTraits.length !== 0) /* @cold */ {
      dropRegainedRemnants(ctx, entity, added);
    }
    return;
  }
  settleMove(ctx, entity, eid, added, removed);
  if (ctx.remnantTraits.length !== 0) /* @cold */ {
    dropRegainedRemnants(ctx, entity, added);
  }
}

/**
 * Steps 2 and 3 of a move that adds traits as part of a larger add. Whoever asked for it tells the
 * queries and runs the add hooks once the rest of that add is in place.
 */
export function placeTraits(
  ctx: WorldContext,
  entity: Entity,
  added: TraitInstance[],
  values: unknown[]
) {
  const eid = getEntityId(entity);
  const graph = ctx.archetypes;
  const before = getArchetype(graph, entity);
  const after = findMoveTarget(graph, before, added, NONE);
  moveRecords(ctx, graph, entity, eid, before, after, added, values, NONE);
  for (let i = 0; i < added.length; i++) holdTraitMembership(eid, added[i]);
}

/** Steps 3 to 5 of a move that somebody listens to or that changes a trait stored by entity id. */
function settleMove(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  added: TraitInstance[],
  removed: TraitInstance[]
) {
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    dropTraitMembership(eid, instance);
    if (instance.splits && ++instance.removes === instance.reviewAt) requestReview(ctx, instance);
  }
  for (let i = 0; i < added.length; i++) holdTraitMembership(eid, added[i]);

  // A query without a list hears of the whole move once. The others hear of it trait by trait.
  reconcileMovedQueries(ctx, entity, added, removed);
  for (let i = 0; i < removed.length; i++) {
    reconcileListedQueries(ctx, entity, removed[i], 'remove', 0);
    settleRemoval(eid, removed[i]);
  }
  for (let i = 0; i < added.length; i++) reconcileListedQueries(ctx, entity, added[i], 'add', 0);

  for (let i = 0; i < added.length; i++) emitTraitAdded(entity, added[i], undefined);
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
    if (!instance.splits) context.add(ctx, eid, instance.store, values[i]);
    else (records ??= new Array<unknown>(added.length))[i] = context.rowAccessors!.init(values[i]);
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
      if (!instance.splits) continue;
      instance.trait[$internal].rowAccessors!.write?.(instance.store, to.id, row, records[i]);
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
 * does not apply. No defer scope is open while the row is filled, so a value is taken to be plain
 * data. A getter on one that changes the world would run with the row half written.
 */
export function placeWithTraits(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[]
): boolean {
  const graph = ctx.archetypes;
  let archetype = graph.root;
  let given = false;
  let byEntity = false;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    let trait: Trait;
    if (typeof config === 'function') trait = config as Trait;
    else if (Array.isArray(config)) {
      const value = config[1];
      if (value !== undefined) {
        if (typeof value !== 'object') return false;
        given = true;
      }
      trait = config[0];
    } else return false;
    const context = trait[$internal];
    if (context.kind !== 'trait' || !context.direct) return false;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) return false;
    if (!instance.splits) {
      if (!isTraitQuiet(instance)) return false;
      byEntity = true;
      continue;
    }
    // A trait named twice is rare and goes the long way, where the first config wins.
    if ((archetype.words[instance.generationId] & instance.bitflag) !== 0) return false;
    archetype = stepArchetype(graph, archetype, instance);
  }
  if (!isArchetypeQuiet(archetype)) return false;

  const eid = getEntityId(entity);
  const row = placeRow(graph, archetype, entity, eid);
  // Storage writes the row whole, from the values that were given and the defaults of the rest.
  const fill = ensureRowFill(archetype.columns, archetype.instances, archetype.id);
  if (given) handGiven(traits);
  fill(row);
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  if (byEntity) placeByEntity(ctx, eid, traits);
  return true;
}

/** Hands storage each value a spawn was given for a table trait, right before the row is filled. */
function handGiven(traits: ConfigurableTrait[]) {
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    if (typeof config === 'function') continue;
    const value = (config as [Trait, unknown])[1];
    const row = (config as [Trait, unknown])[0][$internal].rowAccessors;
    giveRowValue(row, value);
  }
}

/** Records the traits of a spawn that are stored by entity id, each with its value. */
function placeByEntity(ctx: WorldContext, eid: number, traits: ConfigurableTrait[]) {
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    const bare = typeof config === 'function';
    const trait = (bare ? config : (config as [Trait, unknown])[0]) as Trait;
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    if (instance.splits) continue;
    const context = trait[$internal];
    // Named twice, the first config has stored its value and the entity holds the trait.
    if (holdsTrait(ctx, eid, instance)) continue;
    context.add(
      ctx,
      eid,
      instance.store,
      (bare ? undefined : (config as [Trait, unknown])[1]) as never
    );
    holdTraitMembership(eid, instance);
  }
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

/**
 * The move that adds one trait. There is nothing to remove, so it starts at step 2. Where the
 * trait is stored is asked once, and each storage has the steps written out for it alone.
 */
export function addTraitToEntity(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
) {
  if (instance.splits) addTableTrait(ctx, entity, instance, value);
  else addEntityTrait(ctx, entity, instance, value);
}

/** A table trait is one edge of the archetype, which the row crosses. The row records it. */
export function addTableTrait(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
) {
  // An entity that lost the trait to a Removed reader holds its remnant, which goes as it returns.
  if (instance.remnant !== null) /* @cold */ {
    if (addTableTraitOverRemnant(ctx, entity, instance, value)) return;
  }
  const graph = ctx.archetypes;
  const accessors = instance.trait[$internal].rowAccessors!;
  // A tag stores nothing, so it has no record to make or write.
  const write = accessors.write;
  const record = write === undefined ? undefined : accessors.init(value);
  // The archetype the row leaves has every column the two share.
  const before = getArchetype(graph, entity);
  const after = stepArchetype(graph, before, instance);
  const row = moveRow(graph, entity, getEntityId(entity), after, before, false);
  if (write !== undefined) write(instance.store, after.id, row, record);
  instance.version++;

  reconcileTraitQueries(ctx, entity, instance, 'add');

  emitTraitAdded(entity, instance, undefined);
}

/** A trait stored by entity id is written where the entity is, and its mask records it. */
export function addEntityTrait(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
) {
  if (instance.remnant !== null) /* @cold */ {
    if (addEntityTraitOverRemnant(ctx, entity, instance, value)) return;
  }
  const eid = getEntityId(entity);
  instance.trait[$internal].add(ctx, eid, instance.store, value);
  holdEntityMembership(eid, instance);

  reconcileTraitQueries(ctx, entity, instance, 'add');

  emitTraitAdded(entity, instance, undefined);
}

/**
 * The move that removes one trait. There is nothing to add, so it ends at step 4. Its hooks run
 * first, while the entity still holds the trait, and then each storage has its own steps.
 */
export function removeTraitFromEntity(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  emit(instance.removeSubscriptions, entity);
  if (instance.splits) removeTableTrait(ctx, entity, instance);
  else removeEntityTrait(ctx, entity, instance);
}

/** The row crosses the trait's edge back. A living entity that loses a table trait is counted. */
export function removeTableTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  // A trait a Removed reader names leaves its value in its remnant.
  if (instance.remnant !== null) /* @cold */ {
    removeTableTraitIntoRemnant(ctx, entity, instance);
    return;
  }
  const eid = getEntityId(entity);
  // The archetype the row joins has every column the two share.
  const graph = ctx.archetypes;
  const after = stepArchetype(graph, getArchetype(graph, entity), instance);
  moveRow(graph, entity, eid, after, after, false);
  if (++instance.removes === instance.reviewAt) requestReview(ctx, instance);
  dropTableMembership(instance);

  reconcileTraitQueries(ctx, entity, instance, 'remove');
}

/** The value is let go where it stands and the mask records the loss. */
export function removeEntityTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  if (instance.remnant !== null) /* @cold */ {
    removeEntityTraitIntoRemnant(ctx, entity, instance);
    return;
  }
  const eid = getEntityId(entity);
  instance.trait[$internal].remove(ctx, eid, instance.store);
  dropEntityMembership(eid, instance);

  reconcileTraitQueries(ctx, entity, instance, 'remove');
  settleRemoval(eid, instance);
}

/** Steps 3 and 4 for a trait the entity gains. These kinds are stored by entity id, so no row moves. */
export function grantTraitMembership(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  holdTraitMembership(getEntityId(entity), instance);
  reconcileTraitQueries(ctx, entity, instance, 'add');
}

/** Steps 3 and 4 for a trait the entity loses. An entity that does not hold it is left alone. */
export function revokeTraitMembership(ctx: WorldContext, entity: Entity, trait: Trait): void {
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  const eid = getEntityId(entity);
  if (!holdsTrait(ctx, eid, instance)) return;

  /* @cold */ if (assertsEnabled && trait[$internal].relation) {
    const targets = instance.relationTargets?.[eid >>> 10]?.[eid & 1023];
    if (typeof targets === 'number' || (targets !== undefined && targets.length > 0)) {
      throw new Error(
        `Koota: [RELATION_INDEX] Remove relation targets before removing their trait membership. Entity ${entity}, trait ${trait.id}.`
      );
    }
  }
  dropTraitMembership(eid, instance);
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
  if (before !== undefined) dropTraitMembership(eid, before);
  if (after !== undefined) holdTraitMembership(eid, after);
  if (gained !== undefined) holdTraitMembership(eid, gained);
  if (lost !== undefined) dropTraitMembership(eid, lost);
}

/*
 * Removals a Removed reader names leave a remnant. The trait's removal and the remnant's gain are
 * one move where both are in the tables, the value carried across, and adding the trait back
 * takes the remnant away in the same way. A remnant kept by entity id is gained and dropped where
 * the entity stands.
 */

/** A table trait's removals are counted, so the world weighs moving it out of the tables. */
function countRemoval(ctx: WorldContext, instance: TraitInstance) {
  if (++instance.removes === instance.reviewAt) requestReview(ctx, instance);
}

/** Removes a table trait into its remnant. */
export function removeTableTraitIntoRemnant(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance
) {
  const remnant = instance.remnant!;
  const eid = getEntityId(entity);
  const graph = ctx.archetypes;
  countRemoval(ctx, instance);
  // The archetype without the trait has every column the two share, so its compiled copy moves
  // them. A remnant kept by entity id takes the value read before the row moves.
  const rest = stepArchetype(graph, getArchetype(graph, entity), instance);
  if (remnant.splits) crossIntoRemnant(graph, entity, eid, instance, remnant, rest);
  else {
    const value = readLostValue(ctx, eid, instance);
    moveRow(graph, entity, eid, rest, rest, false);
    gainRemnantById(ctx, eid, remnant, value);
  }
  dropTableMembership(instance);
  reconcileTraitQueries(ctx, entity, instance, 'remove');
  recordRemnant(ctx, entity, remnant);
}

/** The row crosses the trait's edge and its remnant's in one move, carrying the value across. */
function crossIntoRemnant(
  graph: ArchetypeGraph,
  entity: Entity,
  eid: number,
  instance: TraitInstance,
  remnant: TraitInstance,
  rest: Archetype
) {
  const after = stepArchetype(graph, rest, remnant);
  moveRowCarrying(graph, entity, eid, after, rest, ensureRemnantCarry(instance, remnant));
  holdTraitMembership(eid, remnant);
}

/** Removes a trait stored by entity id into its remnant. Its value is read before it goes. */
export function removeEntityTraitIntoRemnant(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance
) {
  const remnant = instance.remnant!;
  const eid = getEntityId(entity);
  const value = readLostValue(ctx, eid, instance);
  instance.trait[$internal].remove(ctx, eid, instance.store);
  dropEntityMembership(eid, instance);
  reconcileTraitQueries(ctx, entity, instance, 'remove');
  settleRemoval(eid, instance);
  if (remnant.splits) gainRemnantRow(ctx, entity, eid, remnant, value);
  else gainRemnantById(ctx, eid, remnant, value);
  recordRemnant(ctx, entity, remnant);
}

/** A remnant in the tables is crossed into and the value written to its column. */
function gainRemnantRow(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  remnant: TraitInstance,
  value: unknown
) {
  const graph = ctx.archetypes;
  const before = getArchetype(graph, entity);
  const after = stepArchetype(graph, before, remnant);
  const row = moveRow(graph, entity, eid, after, before, false);
  writeRemnant(remnant, after.id, row, value);
  holdTraitMembership(eid, remnant);
}

/** Writes a lost value into a remnant's columns at a row. A tag remnant stores nothing. */
export function writeRemnant(remnant: TraitInstance, archetype: number, row: number, value: unknown) {
  const accessors = remnant.trait[$internal].rowAccessors!;
  if (accessors.write !== undefined) {
    accessors.write(remnant.store, archetype, row, accessors.init(value));
  }
}

/**
 * Adds a table trait back to an entity that holds its remnant, and the row loses the remnant in
 * the same move. Returns false for an entity without the remnant, or one whose remnant is kept by
 * entity id, which goes where it stands before the add takes its usual path.
 */
export function addTableTraitOverRemnant(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
): boolean {
  const remnant = instance.remnant!;
  if (!holdsTrait(ctx, getEntityId(entity), remnant)) return false;
  if (!remnant.splits) {
    dropRemnant(ctx, entity, remnant);
    return false;
  }
  addTableTraitAcrossRemnant(ctx, entity, instance, remnant, value);
  return true;
}

function addTableTraitAcrossRemnant(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  remnant: TraitInstance,
  value: unknown
) {
  const graph = ctx.archetypes;
  const accessors = instance.trait[$internal].rowAccessors!;
  const write = accessors.write;
  const record = write === undefined ? undefined : accessors.init(value);
  const rest = stepArchetype(graph, getArchetype(graph, entity), remnant);
  const after = stepArchetype(graph, rest, instance);
  const row = moveRow(graph, entity, getEntityId(entity), after, rest, false);
  if (write !== undefined) write(instance.store, after.id, row, record);
  instance.version++;
  countRemoval(ctx, remnant);
  dropTableMembership(remnant);
  refreshRemnantReaders(ctx, entity, remnant);
  reconcileTraitQueries(ctx, entity, instance, 'add');
  emitTraitAdded(entity, instance, undefined);
}

/** The same for a trait stored by entity id, whose remnant goes after it is added. */
export function addEntityTraitOverRemnant(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
): boolean {
  if (!holdsTrait(ctx, getEntityId(entity), instance.remnant!)) return false;
  addEntityTraitAcrossRemnant(ctx, entity, instance, value);
  return true;
}

function addEntityTraitAcrossRemnant(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
) {
  const eid = getEntityId(entity);
  instance.trait[$internal].add(ctx, eid, instance.store, value);
  holdEntityMembership(eid, instance);
  reconcileTraitQueries(ctx, entity, instance, 'add');
  dropRemnant(ctx, entity, instance.remnant!);
  emitTraitAdded(entity, instance, undefined);
}

/** Takes a remnant off a living entity: crossed back over in the tables, or where it stands. */
export function dropRemnant(ctx: WorldContext, entity: Entity, remnant: TraitInstance) {
  const eid = getEntityId(entity);
  if (remnant.splits) dropRemnantRow(ctx, entity, eid, remnant);
  else dropRemnantById(ctx, eid, remnant);
  refreshRemnantReaders(ctx, entity, remnant);
}

function dropRemnantRow(ctx: WorldContext, entity: Entity, eid: number, remnant: TraitInstance) {
  const graph = ctx.archetypes;
  const after = stepArchetype(graph, getArchetype(graph, entity), remnant);
  moveRow(graph, entity, eid, after, after, false);
  countRemoval(ctx, remnant);
  dropTableMembership(remnant);
}

/** After a move that added several traits, takes off the remnants of those the entity regained. */
export function dropRegainedRemnants(ctx: WorldContext, entity: Entity, added: TraitInstance[]) {
  for (let i = 0; i < added.length; i++) dropRegainedRemnant(ctx, entity, added[i]);
}

/** The same for one trait the entity gained. */
export function dropRegainedRemnant(ctx: WorldContext, entity: Entity, added: TraitInstance) {
  const remnant = added.remnant;
  if (remnant !== null && holdsTrait(ctx, getEntityId(entity), remnant)) {
    dropRemnant(ctx, entity, remnant);
  }
}
