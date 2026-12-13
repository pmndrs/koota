import { assertsEnabled } from '../build-flags';
import { returnTraitList, startList } from '../command/batch';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { emit } from '../hook/hook';
import { $internal } from '../internal';
import { reconcileMove, reconcileTraitQueries } from '../query/reconciliation';
import { emitTraitAdded } from '../trait/hooks';
import { createMaskPage, EMPTY_MASK_PAGE } from '../trait/mask-table';
import {
  dropEntityMembership,
  dropTableMembership,
  dropTraitMembership,
  holdEntityMembership,
  holdTraitMembership,
  holdsTrait,
} from '../trait/membership';
import { requestReview } from '../trait/promotion';
import { getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { isArchetypeQuiet, isTraitQuiet, jumpArchetype, stepArchetype } from './graph';
import { markRow, unmarkRow } from './marks';
import { noop } from '../storage/accessors';
import { ensureRowFill, ensureRowFillDefaults, giveRowValue } from '../storage/table';
import { getArchetype, getRow, moveRow, moveRows, placeRow } from './rows';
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
  values: unknown[],
  removed: TraitInstance[]
) {
  const graph = ctx.archetypes;
  // An archetype made along the way can join the list. It is a target, so nothing leaves it.
  const length = archetypes.length;
  let tables = false;
  for (let i = 0; i < added.length; i++) {
    if (added[i].splits) tables = true;
    else holdArchetypeTrait(ctx, archetypes, length, added[i], values[i]);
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
        const value = values[i];
        for (let row = first; row < first + count; row++) write(instance.store, to.id, row, value);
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
  instance: TraitInstance,
  value: unknown
) {
  const add = instance.trait[$internal].add;
  const { masks, bitflag, store } = instance;
  for (let n = 0; n < length; n++) {
    const entities = archetypes[n].entities;
    for (let i = 0; i < entities.length; i++) {
      const eid = getEntityId(entities[i]);
      if ((masks[eid >>> 10][(eid & 1023) << 2] & bitflag) !== 0) continue;
      if (add !== noop) add(ctx, eid, store, value);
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
  let tableAdds = false;
  for (let i = 0; i < added.length; i++) {
    const instance = added[i];
    const context = instance.trait[$internal];
    if (!instance.splits) context.add(ctx, eid, instance.store, values[i]);
    else {
      tableAdds = true;
      const value = values[i];
      // Direct traits whose value is absent or an object need no staging record made first.
      if (
        records === undefined &&
        context.direct &&
        (value === undefined || typeof value === 'object')
      ) {
        continue;
      }
      if (records === undefined) {
        // Borrowed, so a move that starts inside a value being made finds none and makes its own.
        records = graph.records ?? [];
        graph.records = undefined;
        for (let j = 0; j < i; j++) records[j] = values[j];
      }
      records[i] = context.rowAccessors!.init(value);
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
    if (records !== undefined) {
      for (let i = 0; i < added.length; i++) {
        const instance = added[i];
        // Every slot is emptied, so the list that is handed back holds no value of the caller.
        const record = records[i];
        records[i] = undefined;
        if (!instance.splits) continue;
        instance.trait[$internal].rowAccessors!.write?.(instance.store, to.id, row, record);
      }
      graph.records = records;
    } else {
      for (let i = 0; i < added.length; i++) {
        const instance = added[i];
        if (!instance.splits) continue;
        instance.trait[$internal].rowAccessors!.write?.(instance.store, to.id, row, values[i]);
      }
    }
  }
  for (let i = 0; i < removed.length; i++) {
    const instance = removed[i];
    const remove = instance.trait[$internal].remove;
    if (remove !== noop) remove(eid, instance.store);
  }
}

/**
 * The same move for a new entity with one trait, which needs no argument array. It returns what
 * placeWithTraits does, and finishPlacedTrait is the rest of it when somebody listens.
 */
export function placeWithOneTrait(
  ctx: WorldContext,
  entity: Entity,
  config: ConfigurableTrait
): number {
  let trait: Trait;
  let value: unknown;
  if (typeof config === 'function') {
    trait = config as Trait;
  } else if (Array.isArray(config)) {
    value = config[1];
    if (value !== undefined && typeof value !== 'object') return 0;
    trait = config[0];
  } else return 0;
  const context = trait[$internal];
  if (context.kind !== 'trait' || !context.direct) return 0;
  const instance = getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return 0;
  const graph = ctx.archetypes;
  const eid = getEntityId(entity);
  if (!instance.splits) {
    placeRow(graph, graph.root, entity, eid);
    context.add(ctx, eid, instance.store, value as never);
    holdEntityMembership(eid, instance);
    return isTraitQuiet(instance) ? 1 : 2;
  }
  const archetype = stepArchetype(graph, graph.root, instance);
  const row = placeRow(graph, archetype, entity, eid);
  if (archetype.columns.columns.length !== 0) {
    if (value == null) {
      ensureRowFillDefaults(archetype.columns, archetype.instances, archetype.id)(row);
    } else {
      context.rowAccessors!.write!(instance.store, archetype.id, row, value);
    }
  }
  instance.version++;
  return isArchetypeQuiet(archetype) ? 1 : 2;
}

/**
 * Steps 4 and 5 for an entity placed with one trait that somebody listens to. The caller holds a
 * defer scope.
 */
export function finishPlacedTrait(ctx: WorldContext, entity: Entity, config: ConfigurableTrait) {
  const trait = (typeof config === 'function' ? config : (config as [Trait, unknown])[0]) as Trait;
  const instance = getTraitInstance(ctx.traitInstances, trait)!;
  reconcileTraitQueries(ctx, entity, instance, 'add');
  emitTraitAdded(entity, instance, undefined);
}

/**
 * The move that gives a new entity its first traits in one step, which is steps 2 and 3. It
 * applies when every trait is one this world already knows, given no value or a plain one that
 * can be stored as it is. Then no value can fail, so the entity goes straight to its row. A table
 * trait decides which archetype the row is in and a trait stored by entity id is recorded once
 * the row is there.
 *
 * Returns 0, having changed nothing, when it does not apply. Returns 1 when the entity is placed
 * and nobody listens to any of its traits, which is the whole move. Returns 2 when somebody
 * does, and finishPlacement is then the rest of it.
 *
 * No defer scope is open while the row is filled, so a value is taken to be plain data. A getter
 * on one that changes the world would run with the row half written.
 */
export function placeWithTraits(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[]
): number {
  const graph = ctx.archetypes;
  let archetype = graph.root;
  let given = false;
  let byEntity = false;
  let heard = false;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    let trait: Trait;
    if (typeof config === 'function') trait = config as Trait;
    else if (Array.isArray(config)) {
      const value = config[1];
      if (value !== undefined) {
        if (typeof value !== 'object') return 0;
        given = true;
      }
      trait = config[0];
    } else return 0;
    const context = trait[$internal];
    if (context.kind !== 'trait' || !context.direct) return 0;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance === undefined) return 0;
    if (!instance.splits) {
      if (!isTraitQuiet(instance)) heard = true;
      byEntity = true;
      continue;
    }
    // A trait named twice is rare and goes the long way, where the first config wins.
    if ((archetype.words[instance.generationId] & instance.bitflag) !== 0) return 0;
    archetype = stepArchetype(graph, archetype, instance);
  }

  const eid = getEntityId(entity);
  const row = placeRow(graph, archetype, entity, eid);
  // Storage writes the row whole, from the values that were given and the defaults of the rest.
  if (archetype.columns.columns.length !== 0) {
    if (given) {
      const fill = ensureRowFill(archetype.columns, archetype.instances, archetype.id);
      handGiven(traits);
      fill(row);
    } else {
      ensureRowFillDefaults(archetype.columns, archetype.instances, archetype.id)(row);
    }
  }
  const instances = archetype.instances;
  for (let i = 0; i < instances.length; i++) instances[i].version++;
  if (byEntity) placeByEntity(ctx, eid, traits);
  return heard || !isArchetypeQuiet(archetype) ? 2 : 1;
}

/**
 * Steps 4 and 5 for an entity placed with traits somebody listens to. The queries hear of the
 * whole placement once, and the add hooks then run in the order the traits were named. The
 * caller holds a defer scope.
 */
export function finishPlacement(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  const batch = ctx.writeBatch;
  let added: TraitInstance[] | undefined;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    const trait = (typeof config === 'function' ? config : (config as [Trait, unknown])[0]) as Trait;
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    if (added === undefined) {
      added = startList(batch.lentTraits, instance);
      batch.lentTraits = undefined;
    } else if (!added.includes(instance)) added.push(instance);
  }
  if (added === undefined) return;
  reconcileMove(ctx, entity, added, NONE);
  for (let i = 0; i < added.length; i++) emitTraitAdded(entity, added[i], undefined);
  returnTraitList(batch, added);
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
    write === undefined
      ? undefined
      : traitCtx.direct && (value === undefined || typeof value === 'object')
        ? value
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
