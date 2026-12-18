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
  stampEvent,
} from '../trait/membership';
import { requestReview } from '../trait/promotion';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import {
  isArchetypeQuiet,
  isTraitQuiet,
  jumpArchetype,
  stepArchetype,
  trackingReaderSlots,
} from './graph';
import { markRow, unmarkRow } from './marks';
import { noop } from '../storage/accessors';
import { ensureRowFillDefaults } from '../storage/table';
import { getArchetype, getRow, moveRow, moveRows, placeRow } from './rows';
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
      const write = instance.trait[$internal].rowAccessors!.write;
      if (write !== undefined) {
        for (let row = first; row < first + count; row++)
          write(instance.store, to.id, row, undefined);
      }
      instance.version++;
    }
    for (let i = 0; i < removed.length; i++) {
      const instance = removed[i];
      if (!instance.splits || instance.inArchetype[from.id] !== true) continue;
      // Leaving together is one move, so the review that weighs moves counts it once.
      if (++instance.removes === instance.reviewAt) requestReview(ctx, instance);
      dropTableMembership(instance);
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
  const add = instance.trait[$internal].add;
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
  const remove = instance.trait[$internal].remove;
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
    const add = instance.trait[$internal].add;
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
    const remove = instance.trait[$internal].remove;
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
    const context = instance.trait[$internal];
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
      instance.trait[$internal].rowAccessors!.write?.(instance.store, to.id, row, values[i]);
    }
  }
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    const remove = instance.trait[$internal].remove;
    if (remove !== noop) remove(eid, instance.store);
  }
}

/* Only initializers may call user code. Finish them before placing the first row. */
export function placeWithOneTrait(ctx: WorldContext, entity: Entity, trait: Trait, value: unknown) {
  const context = trait[$internal];
  const instance = getTraitInstance(ctx.traitInstances, trait) ?? ensureTraitInstance(ctx, trait);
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
  instance.trait[$internal].add(ctx, eid, instance.store, value);
  placeRow(ctx.archetypes, ctx.archetypes.root, entity, eid);
  holdEntityMembership(eid, instance);
  return instance;
}

export function holdPlacedTrait(ctx: WorldContext, instance: TraitInstance) {
  const batch = ctx.writeBatch;
  batch.traits[batch.traitCount++] = instance;
  holdTraitAdded(batch, instance, undefined);
}

/** A list holds these traits when it names the same ones in the same order. */
function matchesSpawnList(list: SpawnList, traits: ConfigurableTrait[]): boolean {
  const known = list.traits;
  if (known.length !== traits.length) return false;
  for (let i = 0; i < known.length; i++) if (known[i] !== traits[i]) return false;
  return true;
}

/**
 * The archetype a list of bare traits led to on an earlier spawn, or undefined. The list the
 * last spawn matched is tried first, since spawns of one kind tend to come in runs. Any other
 * list is found by a hash of its trait ids.
 */
function findSpawnArchetype(
  graph: ArchetypeGraph,
  traits: ConfigurableTrait[]
): Archetype | undefined {
  const last = graph.lastSpawnList;
  if (last !== undefined && matchesSpawnList(last, traits)) return last.archetype;
  let hash = traits.length;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    if (typeof config !== 'function') return undefined;
    hash = (Math.imul(hash, 31) + (config as Trait).id) | 0;
  }
  const lists = graph.spawnLists;
  const list = lists[hash & (lists.length - 1)];
  if (list === undefined || !matchesSpawnList(list, traits)) return undefined;
  graph.lastSpawnList = list;
  return list.archetype;
}

/** Keeps a list the walk below has just checked, in place of the list its slot held. */
function rememberSpawnList(graph: ArchetypeGraph, traits: ConfigurableTrait[], archetype: Archetype) {
  let hash = traits.length;
  for (let i = 0; i < traits.length; i++) hash = (Math.imul(hash, 31) + (traits[i] as Trait).id) | 0;
  const lists = graph.spawnLists;
  const slot = hash & (lists.length - 1);
  let list = lists[slot];
  if (list === undefined) {
    list = lists[slot] = { traits: traits.slice() as Trait[], archetype };
  } else {
    const known = list.traits;
    for (let i = 0; i < traits.length; i++) known[i] = traits[i] as Trait;
    while (known.length > traits.length) known.pop();
    list.archetype = archetype;
  }
  graph.lastSpawnList = list;
}

/** Known traits with constant defaults can be placed together without staging records. */
export function placeWithTraits(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[]
): boolean {
  const graph = ctx.archetypes;
  let firstSparse = traits.length;
  let archetype = findSpawnArchetype(graph, traits);
  if (archetype === undefined) {
    archetype = graph.root;
    for (let i = 0; i < traits.length; i++) {
      const config = traits[i];
      if (typeof config !== 'function') return false;
      const trait = config as Trait;
      const context = trait[$internal];
      if (context.kind !== 'trait' || !context.direct) return false;
      const instance = getTraitInstance(ctx.traitInstances, trait);
      if (instance === undefined) return false;
      if (!instance.splits) {
        if (i < firstSparse) firstSparse = i;
        continue;
      }
      // A trait named twice is rare and goes the long way, where the first config wins.
      if ((archetype.words[instance.generationId] & instance.bitflag) !== 0) return false;
      archetype = stepArchetype(graph, archetype, instance);
    }
    if (firstSparse === traits.length) rememberSpawnList(graph, traits, archetype);
  }

  const eid = getEntityId(entity);
  placeDefaultRow(graph, archetype, entity, eid);
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  const heard = firstSparse < traits.length && placeByEntity(ctx, eid, traits, firstSparse);
  if (heard || !isArchetypeQuiet(archetype)) {
    const slots =
      firstSparse === traits.length && !ctx.notQueries.length ? trackingReaderSlots(archetype) : null;
    if (slots !== null) stampPlacedTraits(ctx, entity, instances, slots);
    else holdPlacedTraits(ctx, traits);
  }
  return true;
}

function placeDefaultRow(graph: ArchetypeGraph, archetype: Archetype, entity: Entity, eid: number) {
  const row = placeRow(graph, archetype, entity, eid);
  if (archetype.columns.columns.length !== 0) {
    ensureRowFillDefaults(archetype.columns, archetype.instances, archetype.id)(row);
  }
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
    const instance = instances[i];
    if (instance.trackingQueries.length && instance.stamps !== null)
      stampEvent(ctx, instance.stamps, eid, 'add');
  }
  for (let i = 0; i < slots.length; i += 2) {
    const queries = instances[slots[i]].trackingQueries;
    refreshTrackingQuery(ctx, queries[slots[i + 1]], entity, true);
  }
}

function holdPlacedTraits(ctx: WorldContext, traits: ConfigurableTrait[]) {
  for (let i = 0; i < traits.length; i++) {
    if (traits.indexOf(traits[i]) !== i) continue;
    holdPlacedTrait(ctx, getTraitInstance(ctx.traitInstances, traits[i] as Trait)!);
  }
}

/** Place the sparse traits after the row exists and report whether any have listeners. */
function placeByEntity(ctx: WorldContext, eid: number, traits: ConfigurableTrait[], first: number) {
  let heard = false;
  for (let i = first; i < traits.length; i++) {
    const trait = traits[i] as Trait;
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    if (instance.splits) continue;
    // Named twice, the first config has stored its value and the entity holds the trait.
    if (holdsTrait(ctx, eid, instance)) continue;
    trait[$internal].add(ctx, eid, instance.store, undefined);
    holdEntityMembership(eid, instance);
    if (!isTraitQuiet(instance)) heard = true;
  }
  return heard;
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
  const traitCtx = instance.trait[$internal];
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
  instance.trait[$internal].add(ctx, eid, instance.store, value);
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
  const remove = instance.trait[$internal].remove;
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
