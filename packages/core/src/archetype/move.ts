import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import { $internal } from '../internal';
import { reconcileMove, reconcileTraitQueries } from '../query/reconciliation';
import { refreshTrackingQuery } from '../query/tracking';
import { emitTraitAdded, holdTraitAdded } from '../trait/hooks';
import { createMaskPage, EMPTY_MASK_PAGE } from '../trait/mask-table';
import {
  dropEntityMembership,
  dropTableMembership,
  dropTraitMembership,
  holdEntityMembership,
  holdTraitMembership,
  holdsTrait,
  stampTrait,
} from '../trait/membership';
import { requestReview } from '../trait/promotion';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance, TraitTuple } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  isArchetypeQuiet,
  isTraitQuiet,
  jumpArchetype,
  stepArchetype,
  trackingReaderSlots,
} from './graph';
import { markRow, unmarkRow } from './marks';
import { sharedSpace } from './space';
import { noop } from '../storage/accessors';
import { ensureRowFillDefaults } from '../storage/table';
import { getArchetype, getRow, moveRow, moveRows, placeRow } from './rows';
import { lookUpSpawnList, matchesSpawnList } from './spawn-list';
import type { Archetype, ArchetypeGraph, SpawnList } from './types';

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

  for (let i = 0; i < removed.length; i++) emit(removed[i].removeHook, entity);

  const before = getArchetype(graph, entity);
  const after = findMoveTarget(graph, before, added, removed);
  moveRecords(ctx, graph, entity, eid, before, after, added, values, removed);
  // Table traits that nobody listens to have no query to tell and no hook to run. The row has
  // recorded them, so only their revisions (and remove counts) advance.
  if (removed.length === 0 && isArchetypeQuiet(after) && splitsEvery(added)) {
    for (let i = 0; i < added.length; i++) added[i].version++;
    return;
  }
  if (added.length === 0 && isArchetypeQuiet(before) && splitsEvery(removed)) {
    for (let i = 0; i < removed.length; i++) {
      const instance = removed[i];
      instance.version++;
      if (++instance.removes === instance.reviewAt) requestReview(ctx, instance);
    }
    return;
  }
  finishMove(ctx, entity, eid, added, removed);
}

/**
 * The same move for every entity of some archetypes at once. It is for traits nobody listens to,
 * so there is no query to tell and no hook to run, and steps 2 and 3 are the whole of it. A call
 * either adds or removes. A trait stored by entity id is written where each entity stands. Then
 * the rows of each archetype cross together to the one that holds the table traits added and
 * lacks those removed, and each trait added is written to the rows that arrived. An entity that
 * holds a trait added keeps its value, and an archetype that is already its target is left alone.
 */
export function moveArchetypeEntities(
  ctx: WorldContext,
  archetypes: Archetype[],
  added: TraitInstance[],
  removed: TraitInstance[]
) {
  const graph = ctx.archetypes;
  // An archetype made along the way can join the list. It is a target, so nothing leaves it.
  const length = archetypes.length;
  let tables = false;
  for (let i = 0; i < added.length; i++) {
    if (added[i].splits) tables = true;
    else holdArchetypeTrait(ctx, archetypes, length, added[i]);
  }
  for (let i = 0; i < removed.length; i++) {
    if (removed[i].splits) tables = true;
    else dropArchetypeTrait(archetypes, length, removed[i]);
  }
  if (!tables) return;
  for (let n = 0; n < length; n++) {
    const from = archetypes[n];
    const count = from.entities.length;
    if (count === 0) continue;
    const to = findArchetypeTarget(graph, from, added, removed);
    if (to === from) continue;
    const first = moveRows(graph, from, to, removed.length === 0 ? from : to);
    for (let i = 0; i < added.length; i++) {
      const instance = added[i];
      if (!instance.splits || instance.inArchetype[from.id] === true) continue;
      const write = instance.context.rowAccessors!.write;
      if (write !== undefined) {
        for (let row = first; row < first + count; row++)
          write(instance.store, to.id, row, undefined);
      }
      instance.version++;
    }
    // A shared world weighs the cost of one batch. An isolated world counts the same removals
    // as a listener sees, in the order each trait crosses its threshold within the batch.
    const removals = graph.space === sharedSpace ? 1 : count;
    let reviews: TraitInstance[] | undefined;
    for (let i = 0; i < removed.length; i++) {
      const instance = removed[i];
      if (!instance.splits || instance.inArchetype[from.id] !== true) continue;
      instance.removes += removals;
      if (instance.removes >= instance.reviewAt) (reviews ??= []).push(instance);
      dropTableMembership(instance);
    }
    if (reviews) {
      reviews.sort((a, b) => a.reviewAt - a.removes - (b.reviewAt - b.removes));
      for (const instance of reviews) requestReview(ctx, instance);
    }
  }
}

/** Gives a trait stored by entity id to each entity of the archetypes that lacks it. */
function holdArchetypeTrait(
  ctx: WorldContext,
  archetypes: Archetype[],
  length: number,
  instance: TraitInstance
) {
  const add = instance.context.add;
  const { masks, bitflag, store } = instance;
  for (let n = 0; n < length; n++) {
    const entities = archetypes[n].entities;
    for (let i = 0; i < entities.length; i++) {
      const eid = getEntityId(entities[i]);
      if ((masks[eid >>> 10][(eid & 1023) << 2] & bitflag) !== 0) continue;
      if (add !== noop) add(ctx, eid, store, undefined);
      holdEntityMembership(eid, instance);
    }
  }
}

/** Takes a trait stored by entity id from each entity of the archetypes that holds it. */
function dropArchetypeTrait(archetypes: Archetype[], length: number, instance: TraitInstance) {
  const remove = instance.context.remove;
  const { masks, bitflag, store } = instance;
  for (let n = 0; n < length; n++) {
    const entities = archetypes[n].entities;
    for (let i = 0; i < entities.length; i++) {
      const eid = getEntityId(entities[i]);
      if ((masks[eid >>> 10][(eid & 1023) << 2] & bitflag) === 0) continue;
      if (remove !== noop) remove(eid, store);
      dropEntityMembership(eid, instance);
    }
  }
}

/** The archetype the entities of one reach when all of them gain and lose the same table traits. */
function findArchetypeTarget(
  graph: ArchetypeGraph,
  from: Archetype,
  added: TraitInstance[],
  removed: TraitInstance[]
): Archetype {
  // An edge leads to and from its trait, so only a trait that changes the archetype is followed.
  let single: TraitInstance | undefined;
  let changes = 0;
  for (let i = 0; i < added.length; i++) {
    if (!added[i].splits || added[i].inArchetype[from.id] === true) continue;
    single = added[i];
    changes++;
  }
  for (let i = 0; i < removed.length; i++) {
    if (!removed[i].splits || removed[i].inArchetype[from.id] !== true) continue;
    single = removed[i];
    changes++;
  }
  if (changes === 0) return from;
  if (changes === 1) return stepArchetype(graph, from, single!);
  return jumpArchetype(graph, from, added, removed);
}

/** Adds several sparse traits without touching archetypes or rows. */
export function addSparseTraits(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  added: TraitInstance[],
  values: unknown[]
) {
  for (let i = 0; i < added.length; i++) {
    const instance = added[i];
    const add = instance.context.add;
    if (add !== noop) add(ctx, eid, instance.store, values[i]);
  }
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  for (let i = 0; i < added.length; i++) {
    const instance = added[i];
    const generation = instance.masks;
    let page = generation[pageId];
    if (page === EMPTY_MASK_PAGE) page = createMaskPage(generation, pageId);
    page[slot] |= instance.bitflag;
    instance.membership++;
    if (instance.marks !== null) markRow(instance.marks, eid);
    instance.version++;
  }
  reconcileMove(ctx, entity, added, NONE);
  for (let i = 0; i < added.length; i++) emitTraitAdded(entity, added[i], undefined);
}

/** Removes several sparse traits without touching archetypes or rows. */
export function removeSparseTraits(
  ctx: WorldContext,
  entity: Entity,
  eid: number,
  removed: TraitInstance[]
) {
  for (let i = 0; i < removed.length; i++) emit(removed[i].removeHook, entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    const remove = instance.context.remove;
    if (remove !== noop) remove(eid, instance.store);
    instance.masks[pageId][slot] &= ~instance.bitflag;
    instance.membership++;
    if (instance.marks !== null) unmarkRow(instance.marks, eid);
    instance.version++;
  }
  reconcileMove(ctx, entity, NONE, removed);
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

/**
 * Steps 2 and 3 of a move that removes traits as part of a larger removal. Whoever asked for it
 * has run the remove hooks and tells the queries once the rest of that removal is in place.
 */
export function dropTraits(ctx: WorldContext, entity: Entity, removed: TraitInstance[]) {
  const eid = getEntityId(entity);
  const graph = ctx.archetypes;
  const before = getArchetype(graph, entity);
  const after = findMoveTarget(graph, before, NONE, removed);
  moveRecords(ctx, graph, entity, eid, before, after, NONE, NONE, removed);
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    dropTraitMembership(eid, instance);
    if (instance.splits && ++instance.removes === instance.reviewAt) requestReview(ctx, instance);
  }
}

/** Steps 3 to 5 of a move that somebody listens to or that changes a trait stored by entity id. */
function finishMove(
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

  reconcileMove(ctx, entity, added, removed);

  for (let i = 0; i < added.length; i++) emitTraitAdded(entity, added[i], undefined);
}

/**
 * Step 2 of a move. Resolve every table field into the borrowed values list before moving
 * the row. Reading overrides, including tuple elements, can run user code or throw.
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
  let tableAdds = false;
  for (let i = 0; i < added.length; i++) {
    const instance = added[i];
    const context = instance.context;
    if (!instance.splits) context.add(ctx, eid, instance.store, values[i]);
    else {
      tableAdds = true;
      if (values[i] !== undefined || !context.direct) {
        values[i] = context.rowAccessors!.init(values[i]);
      }
    }
  }
  let row = -1;
  if (from !== to) {
    // With traits only added the old archetype's columns are the shared ones, with traits only
    // removed the new one's are, and with both they are searched for.
    const shared = removed.length === 0 ? from : added.length === 0 ? to : undefined;
    row = moveRow(graph, entity, eid, to, shared ?? from, shared === undefined);
  }
  if (tableAdds) {
    if (row === -1) row = getRow(graph, eid);
    for (let i = 0; i < added.length; i++) {
      const instance = added[i];
      if (!instance.splits) continue;
      instance.context.rowAccessors!.write?.(instance.store, to.id, row, values[i]);
    }
  }
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    const remove = instance.context.remove;
    if (remove !== noop) remove(eid, instance.store);
  }
}

/* Only initializers may call user code. Finish them before placing the first row. */
export function placeWithOneTrait(ctx: WorldContext, entity: Entity, trait: Trait, value: unknown) {
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? ensureTraitInstance(ctx, trait);
  const context = instance.context;
  const graph = ctx.archetypes;
  const eid = getEntityId(entity);
  if (!instance.splits) return placeOneSparseTrait(ctx, entity, instance, value);
  const accessors = context.rowAccessors!;
  const defaults = value === undefined && context.direct;
  const record = defaults ? undefined : accessors.init(value);
  const archetype = stepArchetype(graph, graph.root, instance);
  if (defaults) placeDefaultRow(graph, archetype, entity, eid);
  else {
    const row = placeRow(graph, archetype, entity, eid);
    accessors.write?.(instance.store, archetype.id, row, record);
  }
  instance.version++;
  return instance;
}

/** The initializer runs before placement. Query marks need the row before membership is set. */
function placeOneSparseTrait(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
) {
  const eid = getEntityId(entity);
  instance.context.add(ctx, eid, instance.store, value);
  placeRow(ctx.archetypes, ctx.archetypes.root, entity, eid);
  holdEntityMembership(eid, instance);
  return instance;
}

export function holdPlacedTrait(ctx: WorldContext, instance: TraitInstance) {
  const batch = ctx.writeBatch;
  batch.traits[batch.traitCount++] = instance;
  holdTraitAdded(batch, instance, undefined);
}

/** Places an entity with a list of plain traits, or declines a spawn that names anything else. */
export function placeWithTraits(
  ctx: WorldContext,
  entity: Entity,
  configs: ConfigurableTrait[]
): boolean {
  let list = ctx.archetypes.lastSpawnList;
  if (!matchesSpawnList(list, configs)) list = lookUpSpawnList(ctx, configs);
  if (list === undefined) return false;
  const eid = getEntityId(entity);
  const valued = list.valued;
  if (valued) readSpawnValues(ctx, eid, list, configs);
  const { archetype, instances } = list;
  const row = placeDefaultRow(ctx.archetypes, archetype, entity, eid);
  if (valued) writeSpawnValues(list, row, configs);
  const tabled = archetype.instances;
  for (let i = 0; i < tabled.length; i++) tabled[i].version++;
  const heard = tabled.length !== instances.length && holdSparseTraits(eid, instances);
  if (heard || !isArchetypeQuiet(archetype)) holdPlacedTraits(ctx, entity, list);
  return true;
}

/** Leaves the traits for the spawn to publish, or stamps them when only unwatched readers care. */
function holdPlacedTraits(ctx: WorldContext, entity: Entity, { instances, archetype }: SpawnList) {
  const tabled = archetype.instances;
  const slots =
    tabled.length !== instances.length || ctx.notQueries.length
      ? null
      : trackingReaderSlots(archetype);
  if (slots !== null) stampPlacedTraits(ctx, entity, tabled, slots);
  else for (let i = 0; i < instances.length; i++) holdPlacedTrait(ctx, instances[i]);
}

/**
 * Reads every value before the entity has a row, since reading one can run user code or throw. A
 * sparse trait stores its value at once, under an id nothing can reach yet. The record of a table
 * trait takes the place of its config, in the list that belongs to this spawn.
 */
function readSpawnValues(ctx: WorldContext, eid: number, list: SpawnList, configs: unknown[]) {
  const instances = list.instances;
  let i = 0;
  try {
    for (; i < instances.length; i++) {
      const config = configs[i];
      const bare = typeof config === 'function';
      const value = bare ? undefined : (config as TraitTuple)[1];
      const instance = instances[i];
      const context = instance.context;
      if (!instance.splits) context.add(ctx, eid, instance.store, value);
      else if (!bare || !context.direct) configs[i] = context.rowAccessors!.init(value);
    }
  } catch (error) {
    discardSparseValues(eid, instances, i);
    throw error;
  }
}

/** Lets go of the sparse values stored before a later one threw. */
function discardSparseValues(eid: number, instances: TraitInstance[], count: number) {
  for (let i = 0; i < count; i++) {
    const instance = instances[i];
    if (!instance.splits) instance.context.remove(eid, instance.store);
  }
}

/** Writes the records over the row. A bare trait with constant defaults is already filled in. */
function writeSpawnValues(list: SpawnList, row: number, records: unknown[]) {
  const { traits, instances, archetype } = list;
  for (let i = 0; i < instances.length; i++) {
    const record = records[i];
    const instance = instances[i];
    const context = instance.context;
    if (!instance.splits || (context.direct && record === traits[i])) continue;
    context.rowAccessors!.write?.(instance.store, archetype.id, row, record);
  }
}

/** Records the sparse traits once the row exists and reports whether any have listeners. */
function holdSparseTraits(eid: number, instances: TraitInstance[]): boolean {
  let heard = false;
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    if (instance.splits) continue;
    holdEntityMembership(eid, instance);
    if (!isTraitQuiet(instance)) heard = true;
  }
  return heard;
}

/** Places a row and fills in the constant defaults of its traits. */
/* @inline */ function placeDefaultRow(
  graph: ArchetypeGraph,
  archetype: Archetype,
  entity: Entity,
  eid: number
) {
  const row = placeRow(graph, archetype, entity, eid);
  if (archetype.columns.columns.length !== 0) {
    ensureRowFillDefaults(archetype.columns, archetype.instances, archetype.id)(row);
  }
  return row;
}

/** The completed row holds each trait once. Unwatched readers only need the addition stamps. */
function stampPlacedTraits(
  ctx: WorldContext,
  entity: Entity,
  instances: TraitInstance[],
  slots: number[]
) {
  const eid = getEntityId(entity);
  for (let i = 0; i < instances.length; i++) {
    stampTrait(ctx, instances[i], eid, 'add');
  }
  for (let i = 0; i < slots.length; i += 2) {
    const queries = instances[slots[i]].trackingQueries;
    refreshTrackingQuery(ctx, queries[slots[i + 1]], entity, true);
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
  const total = added.length + removed.length;
  if (total === 1) {
    const single = added.length === 1 ? added[0] : removed[0];
    return single.splits ? stepArchetype(graph, from, single) : from;
  }
  let to = from;
  for (let i = 0; i < removed.length; i++) {
    if (!removed[i].splits) continue;
    const next = to.edges[removed[i].edge];
    if (next === undefined) return jumpArchetype(graph, from, added, removed);
    to = next;
  }
  for (let i = 0; i < added.length; i++) {
    if (!added[i].splits) continue;
    const next = to.edges[added[i].edge];
    if (next === undefined) return jumpArchetype(graph, from, added, removed);
    to = next;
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
  const graph = ctx.archetypes;
  const traitCtx = instance.context;
  const accessors = traitCtx.rowAccessors!;
  // A tag stores nothing, so it has no record to make or write.
  const write = accessors.write;
  const record =
    write === undefined || (traitCtx.direct && value === undefined)
      ? undefined
      : accessors.init(value);
  // The archetype the row leaves has every column the two share.
  const before = getArchetype(graph, entity);
  const after = stepArchetype(graph, before, instance);
  const row = moveRow(graph, entity, getEntityId(entity), after, before, false);
  if (write !== undefined) write(instance.store, after.id, row, record);
  instance.version++;

  if (
    instance.queries.length !== 0 ||
    instance.trackingQueries.length !== 0 ||
    instance.anchorRelations.length !== 0
  ) {
    reconcileTraitQueries(ctx, entity, instance, 'add');
  }

  emitTraitAdded(entity, instance, undefined);
}

/** A trait stored by entity id is written where the entity is, and its mask records it. */
export function addEntityTrait(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  value: unknown
) {
  const eid = getEntityId(entity);
  instance.context.add(ctx, eid, instance.store, value);
  holdEntityMembership(eid, instance);

  if (
    instance.queries.length !== 0 ||
    instance.trackingQueries.length !== 0 ||
    instance.anchorRelations.length !== 0
  ) {
    reconcileTraitQueries(ctx, entity, instance, 'add');
  }

  emitTraitAdded(entity, instance, undefined);
}

/**
 * The move that removes one trait. There is nothing to add, so it ends at step 4. Its hooks run
 * first, while the entity still holds the trait, and then each storage has its own steps.
 */
export function removeTraitFromEntity(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  emit(instance.removeHook, entity);
  if (instance.splits) removeTableTrait(ctx, entity, instance);
  else removeEntityTrait(ctx, entity, instance);
}

/** The row crosses the trait's edge back. A living entity that loses a table trait is counted. */
export function removeTableTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const eid = getEntityId(entity);
  // The archetype the row joins has every column the two share.
  const graph = ctx.archetypes;
  const after = stepArchetype(graph, getArchetype(graph, entity), instance);
  moveRow(graph, entity, eid, after, after, false);
  if (++instance.removes === instance.reviewAt) requestReview(ctx, instance);
  dropTableMembership(instance);

  if (
    instance.queries.length !== 0 ||
    instance.trackingQueries.length !== 0 ||
    instance.anchorRelations.length !== 0
  ) {
    reconcileTraitQueries(ctx, entity, instance, 'remove');
  }
}

/** The references the value holds are let go where it stands and the mask records the loss. */
export function removeEntityTrait(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const eid = getEntityId(entity);
  const remove = instance.context.remove;
  if (remove !== noop) remove(eid, instance.store);
  dropEntityMembership(eid, instance);

  if (
    instance.queries.length !== 0 ||
    instance.trackingQueries.length !== 0 ||
    instance.anchorRelations.length !== 0
  ) {
    reconcileTraitQueries(ctx, entity, instance, 'remove');
  }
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
