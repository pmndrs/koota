import { jumpArchetype } from '../archetype/graph';
import { placeRows } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { writeEntityIndex } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { writeFreePages } from '../entity/page-allocator';
import { completeLoadedEntity } from '../entity/spawn';
import type { Entity } from '../entity/types';
import { getIdentifierOwners } from '../identifier/ownership';
import type { IdentifierKey } from '../identifier/types';
import { $internal } from '../internal';
import { IsExcluded } from '../query/terms';
import { isOrderedTrait } from '../relation/ordered';
import { $relation } from '../relation/relation';
import type { Relation } from '../relation/types';
import type { Column, NumericColumn } from '../storage/types';
import { holdsTrait } from '../trait/membership';
import {
  awaitReview,
  leaveSavedTables,
  listWaitingReviews,
  restoreStorage,
} from '../trait/promotion';
import { ensureTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { World, WorldContext } from '../world/types';
import { copyValue } from './copy';
import { holdListeners, restoreListeners } from './listeners';
import { loadTracking, saveTracking } from './tracking';
import type {
  SaveOptions,
  SavedColumns,
  SavedIdentifier,
  SavedOrder,
  SavedRelation,
  SavedSparse,
  SavedTable,
  SavedTrait,
  SavedWorld,
} from './types';

/** Whether a trait keeps a record for each holder. A pair or a key is kept by its own kind. */
function keepsRecords(trait: Trait): boolean {
  const context = trait[$internal];
  return (
    context.type !== 'tag' &&
    context.relation === null &&
    context.identifier === undefined &&
    !isOrderedTrait(trait)
  );
}

/**
 * Whether a trait is one a table keeps in whole columns: a record or a tag that a holder has for
 * no other reason than that it was added. A machine and its states, a pair, a key and an ordered
 * trait each bring more than a record, so an entity is given those one at a time.
 */
function isPlain(trait: Trait): boolean {
  return trait[$internal].kind === 'trait' && !isOrderedTrait(trait);
}

/**
 * Whether a trait's records hold objects of the app, which a save copies so that the saved world
 * and the live one share nothing. A read gives a new record with new tuples, so a record of fields
 * that are numbers, strings, booleans and tuples of those is a copy already.
 */
function holdsObjects(trait: Trait): boolean {
  const schema = trait.schema as unknown;
  if (typeof schema === 'function') return true;
  for (const field of Object.values(schema as Record<string, unknown>)) {
    if (typeof field === 'function') return true;
  }
  return false;
}

/** The traits a list of the app names. A relation stands for the trait that backs it. */
function listTraits(list: (Trait | Relation<Trait>)[] | undefined): Set<Trait> | null {
  if (list === undefined) return null;
  const traits = new Set<Trait>();
  for (const entry of list) traits.add($relation in entry ? entry[$internal].trait : entry);
  return traits;
}

/**
 * Whether a save leaves the records of a trait out. A list names a machine for its states too.
 * Only a plain trait has records to leave out: a pair, a key and a state are who holds what, and
 * a save always holds that.
 */
function isLeftOut(trait: Trait, { exclude, include }: Pick<SavedWorld, 'exclude' | 'include'>) {
  const list = exclude ?? include;
  if (list === null || !isPlain(trait) || trait === IsExcluded) return false;
  const machine = trait[$internal].machine?.trait;
  const listed = list.has(trait) || (machine !== undefined && list.has(machine));
  return listed === (exclude !== null);
}

/** Reads the records of a trait by entity for a save. */
function copyRecords(world: World, trait: Trait, entities: Entity[]) {
  const copies = holdsObjects(trait);
  return entities.map((entity) => {
    const value = world.get(entity, trait);
    return copies ? copyValue(value) : value;
  });
}

/**
 * Reads what a table holds of one of its traits. A plain trait is read a column at a time: its
 * records in row order where it stores whole records, and otherwise the column of each field,
 * where a tuple takes as many places as it has elements. Only a field made by a function holds
 * objects.
 */
function copyColumns(world: World, node: Archetype, place: number): SavedColumns {
  const instance = node.instances[place];
  const trait = instance.trait;
  if (!keepsRecords(trait)) return null;
  if (!isPlain(trait)) return copyRecords(world, trait, node.entities);
  const count = node.entities.length;
  const copies = holdsObjects(trait);
  const store = instance.store as Column[] | Record<string, Column[]>;
  if (Array.isArray(store)) {
    const records = count === 0 ? [] : (store[node.id] as unknown[]).slice(0, count);
    if (copies) for (let row = 0; row < count; row++) records[row] = copyValue(records[row]);
    return records;
  }
  const schema = instance.schema as Record<string, unknown>;
  const fields: Record<string, Column> = {};
  let slot = node.columns.starts[place];
  for (const key in store) {
    const length = count * node.columns.strides[slot++];
    const column = length === 0 ? [] : store[key][node.id].slice(0, length);
    if (copies && typeof schema[key] === 'function') {
      for (let i = 0; i < length; i++) column[i] = copyValue(column[i]) as never;
    }
    fields[key] = column;
  }
  return fields;
}

/**
 * Hands a saved value to a load as a copy, so a save can be loaded again. The world's own record
 * is filled where it is, so what the app took from the world before the load is still what the
 * world holds.
 */
function reviveValue(value: unknown, copies: boolean, held?: unknown): unknown {
  if (!copies || value === undefined || value === null) return value;
  const copy = copyValue(value);
  return held === undefined ? copy : fillValue(held, copy);
}

/**
 * Fills an object with what a copy of its saved self holds and returns it. An object of another
 * kind than the saved one, and a list or any other built in object, is replaced by the copy.
 */
function fillValue(held: unknown, saved: unknown): unknown {
  if (held === null || typeof held !== 'object' || saved === null || typeof saved !== 'object') {
    return saved;
  }
  if (
    Object.getPrototypeOf(held) !== Object.getPrototypeOf(saved) ||
    Object.prototype.toString.call(saved) !== '[object Object]'
  ) {
    return saved;
  }
  const into = held as Record<string, unknown>;
  const from = saved as Record<string, unknown>;
  for (const key of Object.keys(from)) into[key] = fillValue(into[key], from[key]);
  for (const key of Object.keys(into)) if (!(key in from)) delete into[key];
  return into;
}

/** Writes the saved columns of a plain trait into the rows a table has just taken from `first`. */
function writeColumns(
  instance: TraitInstance,
  node: Archetype,
  first: number,
  saved: Exclude<SavedColumns, null>,
  { entities }: SavedTable,
  copies: boolean,
  worldEntity: Entity,
  held: unknown
) {
  if (Array.isArray(saved)) {
    const column = (instance.store as unknown[][])[node.id];
    for (let row = 0; row < saved.length; row++) {
      const mine = entities[row] === worldEntity ? held : undefined;
      column[first + row] = reviveValue(saved[row], copies, mine);
    }
    return;
  }
  const store = instance.store as Record<string, Column[]>;
  const schema = instance.schema as Record<string, unknown>;
  for (const key in store) {
    const column = store[key][node.id];
    const values = saved[key];
    const start = first * (values.length / entities.length);
    if (!Array.isArray(column)) column.set(values as NumericColumn, start);
    else if (typeof schema[key] !== 'function') {
      for (let i = 0; i < values.length; i++) column[start + i] = values[i];
    } else {
      for (let row = 0; row < values.length; row++) {
        const mine =
          entities[row] === worldEntity ? (held as Record<string, unknown>)?.[key] : undefined;
        column[start + row] = reviveValue(values[row], copies, mine);
      }
    }
  }
}

/** Gives the rows a table has just taken the records their entities hold of a trait left out. */
function writeLive(
  instance: TraitInstance,
  node: Archetype,
  first: number,
  entities: Entity[],
  live: Map<Entity, unknown>
) {
  const { init, write } = instance.context.rowAccessors!;
  for (let row = 0; row < entities.length; row++) {
    write?.(instance.store, node.id, first + row, init(live.get(entities[row])));
  }
}

/** The saved columns of some rows of a table, in the order given. */
function pickRows(saved: SavedColumns, rows: number[], count: number): SavedColumns {
  if (saved === null) return null;
  if (Array.isArray(saved)) return rows.map((row) => saved[row]);
  const fields: Record<string, Column> = {};
  for (const key in saved) {
    const column = saved[key];
    const stride = column.length / count;
    const picked = column.slice(0, rows.length * stride);
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j < stride; j++) picked[i * stride + j] = column[rows[i] * stride + j];
    }
    fields[key] = picked;
  }
  return fields;
}

/**
 * The tables a load fills. A trait the save left out that is still in the tables stays only on
 * the entities that hold it now, so the rows of a saved table that held it are shared out by
 * which of those traits each entity holds, in the order they had.
 */
function shareRows(
  saved: SavedWorld,
  skips: boolean[],
  live: Map<Trait, Map<Entity, unknown>>
): SavedTable[] {
  const tables: SavedTable[] = [];
  for (const table of saved.tables) {
    const open = table.traits.filter((place) => skips[place]);
    if (open.length === 0) {
      tables.push(table);
      continue;
    }
    const groups = new Map<string, number[]>([[open.join(), []]]);
    for (let row = 0; row < table.entities.length; row++) {
      const key = open
        .filter((place) => live.get(saved.traits[place].trait)?.has(table.entities[row]))
        .join();
      const rows = groups.get(key);
      if (rows === undefined) groups.set(key, [row]);
      else rows.push(row);
    }
    for (const [key, rows] of groups) {
      const held = key === '' ? [] : key.split(',').map(Number);
      const kept: number[] = [];
      for (let i = 0; i < table.traits.length; i++) {
        if (!skips[table.traits[i]] || held.includes(table.traits[i])) kept.push(i);
      }
      tables.push({
        traits: kept.map((i) => table.traits[i]),
        entities: rows.map((row) => table.entities[row]),
        values: kept.map((i) => pickRows(table.values[i], rows, table.entities.length)),
      });
    }
  }
  return tables;
}

function assertAtRest(ctx: WorldContext, operation: string) {
  if (ctx.deferDepth !== 0 || ctx.walkDepth !== 0) {
    throw new Error(`Koota: [SAVE_AT_REST] A world can ${operation} only between its changes.`);
  }
}

/**
 * Saves what a world holds, to be loaded in the same process. Every table and row comes back as
 * it was. The app can name the traits to leave out, or the only ones to save. A trait left out is
 * not the save's to restore, so it cannot shape a table the save holds: the save stores it by
 * entity id from here on where it shares a table with what is saved, and a load leaves it on the
 * entities that hold it by then and gives it to no other. One that has to stay in the tables
 * moves the rows of the entities that hold it no more.
 */
export function saveWorld(world: World, options?: SaveOptions): SavedWorld {
  const ctx = world[$internal];
  assertAtRest(ctx, 'be saved');
  const lists = { exclude: listTraits(options?.exclude), include: listTraits(options?.include) };
  if (lists.exclude !== null && lists.include !== null) {
    throw new Error('Koota: [SAVE_LISTS] A save takes a list to exclude or one to include.');
  }

  for (const node of ctx.archetypes.nodes.slice()) {
    const instances = node.instances;
    if (instances.every(({ trait }) => isLeftOut(trait, lists))) continue;
    for (const instance of instances.slice()) {
      if (isLeftOut(instance.trait, lists)) leaveSavedTables(ctx, instance);
    }
  }

  const traits: SavedTrait[] = [];
  const places = new Map<TraitInstance, number>();
  const sparseInstances: TraitInstance[] = [];
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait.id]!;
    if (!instance.splits) sparseInstances.push(instance);
    places.set(instance, traits.length);
    traits.push({
      trait,
      storage: instance.context.storage,
      removes: instance.removes,
      reviewAt: instance.reviewAt,
      removesWindow: instance.removesWindow,
    });
  }
  const placeOf = (instance: TraitInstance) => places.get(instance)!;

  const index = ctx.entityIndex;
  const tables: SavedTable[] = [];
  for (const node of ctx.archetypes.nodes) {
    const entities = node.entities.slice();
    const table: SavedTable = { traits: [], entities, values: [] };
    for (let i = 0; i < node.instances.length; i++) {
      table.traits.push(placeOf(node.instances[i]));
      const skips = isLeftOut(node.instances[i].trait, lists);
      table.values.push(skips ? null : copyColumns(world, node, i));
    }
    tables.push(table);
  }

  const alive = index.dense.slice(0, index.aliveCount);
  const sparse: SavedSparse[] = [];
  for (const instance of sparseInstances) {
    if (isLeftOut(instance.trait, lists)) continue;
    const entities = alive.filter((entity) => holdsTrait(ctx, getEntityId(entity), instance));
    if (entities.length === 0) continue;
    sparse.push({
      trait: placeOf(instance),
      entities,
      values: keepsRecords(instance.trait) ? copyRecords(world, instance.trait, entities) : null,
    });
  }

  const relations: SavedRelation[] = [];
  for (const instance of ctx.relations) {
    const relation = instance.trait[$internal].relation as Relation<Trait>;
    const sources = alive.filter((entity) => holdsTrait(ctx, getEntityId(entity), instance));
    if (sources.length === 0) continue;
    const targets = sources.map((entity) => world.targetsFor(entity, relation));
    const stored = instance.trait[$internal].type !== 'tag';
    const copies = holdsObjects(instance.trait);
    const buckets: Entity[][] = [];
    for (const bucket of instance.relationSourcesByTarget ?? []) {
      if (bucket !== undefined && bucket.length !== 0) buckets.push([bucket.target!, ...bucket]);
    }
    relations.push({
      trait: placeOf(instance),
      sources,
      targets,
      values: sources.map((entity, i) =>
        stored
          ? targets[i].map((target) => {
              const value = world.get(entity, relation(target));
              return copies ? copyValue(value) : value;
            })
          : null
      ),
      buckets,
    });
  }

  const identifiers: SavedIdentifier[] = [];
  const orders: SavedOrder[] = [];
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait.id]!;
    const keyed = instance.identifier;
    if (keyed === undefined && !isOrderedTrait(trait)) continue;
    const entities = alive.filter((entity) => holdsTrait(ctx, getEntityId(entity), instance));
    if (entities.length === 0) continue;
    if (keyed === undefined) {
      orders.push({
        trait: placeOf(instance),
        entities,
        orders: entities.map((entity) => Array.from(world.get(entity, trait) as Iterable<Entity>)),
      });
      continue;
    }
    const shared: SavedIdentifier['shared'] = [];
    const collect = (scope: Entity | undefined, owners: Map<IdentifierKey, Entity | Entity[]>) => {
      for (const [key, held] of owners) {
        if (typeof held === 'object' && held.length > 1) shared.push([scope ?? null, key, ...held]);
      }
    };
    collect(undefined, keyed.owners);
    if (keyed.scopes !== undefined)
      for (const [scope, owners] of keyed.scopes) collect(scope, owners);
    identifiers.push({
      trait: placeOf(instance),
      entities,
      keys: entities.map((entity) => {
        const eid = getEntityId(entity);
        return keyed.targets[eid >>> 10][eid & 1023]!;
      }),
      shared,
    });
  }

  return {
    traits,
    ...lists,
    handles: index.dense.slice(),
    alive: index.aliveCount,
    pages: index.ownedPages.slice(),
    generations: index.ownedPages.map((page) => Array.from(index.allocator.generations[page])),
    freePages: index.allocator.freePages.slice(),
    freeGenerations: index.allocator.freePages.map((page) =>
      Array.from(index.allocator.generations[page])
    ),
    pageCount: index.allocator.generations.length,
    worldEntity: ctx.worldEntity!,
    tables,
    sparse,
    relations,
    identifiers,
    orders,
    tracking: saveTracking(ctx, places),
    round: ctx.round,
    systemRounds: ctx.systemRounds.slice(),
    reviewNodes: ctx.archetypes.reviewNodes,
    waiting: listWaitingReviews(ctx).map((instance) =>
      instance === undefined ? -1 : placeOf(instance)
    ),
  };
}

/**
 * Loads a saved world in place of what the world holds. The world is emptied as a reset empties
 * it, then every entity is placed again under its own handle, table by table and row by row, so
 * the tables and their rows come back in the order they had. The world gives what empties it.
 */
export function loadWorld(world: World, saved: SavedWorld, emptyWorld: (ctx: WorldContext) => void) {
  const ctx = world[$internal];
  assertAtRest(ctx, 'load');
  const traits = saved.traits.map(({ trait }) => trait);
  const copies = traits.map(holdsObjects);

  // The traits the save left out, as the world holds them now, by the entities that are alive
  // on both sides of the load. The world entity is the world's on both. A trait the world took up
  // after the save keeps the storage the world had chosen for it.
  const skips = traits.map((trait) => isLeftOut(trait, saved));
  const live = new Map<Trait, Map<Entity, unknown>>();
  const later: TraitInstance[] = [];
  const survives = new Set(saved.handles.slice(0, saved.alive));
  for (const trait of ctx.traits) {
    if (!isLeftOut(trait, saved)) continue;
    const instance = ctx.traitInstances[trait.id]!;
    if (!traits.includes(trait)) later.push(instance);
    const holders = new Map<Entity, unknown>();
    const index = ctx.entityIndex;
    for (let i = 0; i < index.aliveCount; i++) {
      const entity = index.dense[i];
      if (!holdsTrait(ctx, getEntityId(entity), instance)) continue;
      const after = entity === ctx.worldEntity ? saved.worldEntity : entity;
      if (survives.has(after)) holders.set(after, world.get(entity, trait));
    }
    live.set(trait, holders);
  }

  const held = holdListeners(ctx);
  // The records of the world's own traits that hold objects, which a load fills where they are.
  const own = new Map<Trait, unknown>();
  for (let i = 0; i < traits.length; i++) {
    if (keepsRecords(traits[i]) && copies[i] && world.has(traits[i])) {
      own.set(traits[i], world.get(traits[i]));
    }
  }
  emptyWorld(ctx);

  // Every entity is live from the start, so a pair can name an entity that is placed after it.
  const index = ctx.entityIndex;
  writeEntityIndex(index, saved.handles, saved.alive, saved.pages, saved.generations);
  writeFreePages(index.allocator, saved.freePages, saved.freeGenerations, saved.pageCount);
  ctx.worldEntity = saved.worldEntity;

  const instances = traits.map((trait, i) => {
    const instance = ensureTraitInstance(ctx, trait);
    const { storage, removes, reviewAt, removesWindow } = saved.traits[i];
    restoreStorage(ctx, instance, storage);
    instance.removes = removes;
    instance.reviewAt = reviewAt;
    instance.removesWindow = removesWindow;
    return instance;
  });

  // What each entity holds beyond the traits of its table.
  const extras = new Map<Entity, ConfigurableTrait[]>();
  const extend = (entity: Entity, config: ConfigurableTrait) => {
    const list = extras.get(entity);
    if (list === undefined) extras.set(entity, [config]);
    else list.push(config);
  };
  const pairsOf = new Map<Trait, Map<Entity, ConfigurableTrait[]>>();
  for (const { trait: place, sources, targets, values } of saved.relations) {
    const relation = traits[place][$internal].relation as Relation<Trait>;
    const bySource = new Map<Entity, ConfigurableTrait[]>();
    for (let i = 0; i < sources.length; i++) {
      bySource.set(
        sources[i],
        targets[i].map(
          (target, j) =>
            relation(
              target,
              reviveValue(values[i]?.[j] ?? undefined, copies[place]) as never
            ) as ConfigurableTrait
        )
      );
    }
    pairsOf.set(traits[place], bySource);
  }
  for (const { trait: place, entities, keys } of saved.identifiers) {
    const identifier = traits[place][$internal].identifier!;
    const byEntity = new Map<Entity, ConfigurableTrait[]>();
    for (let i = 0; i < entities.length; i++) byEntity.set(entities[i], [identifier(keys[i])]);
    pairsOf.set(traits[place], byEntity);
  }
  const configure = (place: number, entity: Entity, value: unknown, out: ConfigurableTrait[]) => {
    const trait = traits[place];
    const pairs = pairsOf.get(trait);
    if (pairs !== undefined) {
      const list = pairs.get(entity);
      if (list !== undefined) for (const pair of list) out.push(pair);
    } else if (value === undefined || value === null) out.push(trait as ConfigurableTrait);
    else {
      const mine = entity === saved.worldEntity ? own.get(trait) : undefined;
      out.push([trait, reviveValue(value, copies[place], mine)] as ConfigurableTrait);
    }
  };
  for (const { trait: place, entities, values } of saved.sparse) {
    const list: ConfigurableTrait[] = [];
    for (let i = 0; i < entities.length; i++) {
      list.length = 0;
      configure(place, entities[i], values?.[i], list);
      for (const config of list) extend(entities[i], config);
    }
  }

  // A table is made when the saved world made it, whether or not it has rows now.
  const graph = ctx.archetypes;
  graph.reviewNodes = Infinity;
  const tables = shareRows(saved, skips, live);
  const nodes = tables.map((table) =>
    jumpArchetype(
      graph,
      graph.root,
      table.traits.map((place) => instances[place]),
      []
    )
  );

  // The rows of a table are placed together and the columns of its plain traits written whole.
  // Whatever else an entity holds is then given to it where it is.
  const configs: ConfigurableTrait[] = [];
  for (let t = 0; t < tables.length; t++) {
    const table = tables[t];
    const node = nodes[t];
    const first = placeRows(graph, node, table.entities);
    const rest: number[] = [];
    for (let i = 0; i < table.traits.length; i++) {
      const place = table.traits[i];
      const trait = traits[place];
      if (!isPlain(trait)) {
        rest.push(i);
        continue;
      }
      const instance = instances[place];
      const values = table.values[i];
      if (skips[place]) {
        if (keepsRecords(trait)) writeLive(instance, node, first, table.entities, live.get(trait)!);
      } else if (values !== null && table.entities.length !== 0) {
        const mine = own.get(trait);
        writeColumns(instance, node, first, values, table, copies[place], saved.worldEntity, mine);
      }
      instance.version++;
    }
    for (let row = 0; row < table.entities.length; row++) {
      const entity = table.entities[row];
      configs.length = 0;
      for (const i of rest) {
        const values = table.values[i] as unknown[] | null;
        configure(table.traits[i], entity, values?.[row], configs);
      }
      const more = extras.get(entity);
      if (more !== undefined) for (const config of more) configs.push(config);
      if (configs.length !== 0) completeLoadedEntity(ctx, entity, configs, node);
    }
  }

  // A trait the save left out and no table holds stays on the entities that hold it now, while
  // nobody listens. So does one the app took up after the save, which moves an entity out of the
  // row it had where the trait is in the tables, as the add did.
  for (const { trait, context, removes, reviewAt, removesWindow } of later) {
    const instance = ensureTraitInstance(ctx, trait);
    restoreStorage(ctx, instance, context.storage);
    instance.removes = removes;
    instance.reviewAt = reviewAt;
    instance.removesWindow = removesWindow;
  }
  for (const [trait, holders] of live) {
    for (const [entity, value] of holders) {
      if (world.has(entity, trait)) continue;
      world.add(entity, (keepsRecords(trait) ? [trait, value] : trait) as ConfigurableTrait);
    }
  }

  // The sources of each target follow history, so they are written as they were.
  for (const { trait: place, buckets } of saved.relations) {
    const instance = instances[place];
    const bySource = instance.relationSourcesByTarget!;
    instance.relationSlots = undefined;
    for (const [target, ...sources] of buckets) {
      const bucket = bySource[getEntityId(target)]!;
      for (let i = 0; i < sources.length; i++) bucket[i] = sources[i];
    }
  }
  for (const { trait: place, shared } of saved.identifiers) {
    const keyed = instances[place].identifier!;
    for (const [scope, key, ...owners] of shared) {
      const held = getIdentifierOwners(keyed, scope ?? undefined).get(key) as Entity[];
      for (let i = 0; i < owners.length; i++) {
        const eid = getEntityId(owners[i]);
        held[i] = owners[i];
        keyed.positions![eid >>> 10][eid & 1023] = i;
      }
    }
  }
  for (const { trait: place, entities, orders } of saved.orders) {
    for (let i = 0; i < entities.length; i++) {
      const view = world.get(entities[i], traits[place]) as { source: { write(): Entity[] } };
      const list = view.source.write();
      for (let j = 0; j < orders[i].length; j++) list[j] = orders[i][j];
    }
  }
  graph.reviewNodes = saved.reviewNodes;
  ctx.round = saved.round;
  ctx.systemRounds = saved.systemRounds.slice();
  for (const place of saved.waiting) awaitReview(ctx, place === -1 ? undefined : instances[place]);
  loadTracking(ctx, saved.tracking, instances);
  restoreListeners(ctx, held);
}
