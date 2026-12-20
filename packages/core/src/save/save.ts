import { jumpArchetype } from '../archetype/graph';
import { placeRows } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { writeEntityIndex } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { writeFreePages } from '../entity/page-allocator';
import { completeLoadedEntity } from '../entity/spawn';
import type { Entity } from '../entity/types';
import { $identifier } from '../identifier/identifier';
import { getIdentifierOwners } from '../identifier/ownership';
import type { Identifier, IdentifierKey } from '../identifier/types';
import { $internal } from '../internal';
import { IsExcluded } from '../query/terms';
import type { TrackingModifierFactory } from '../query/types';
import { isOrderedTrait } from '../relation/ordered';
import { $relation } from '../relation/relation';
import type { Relation } from '../relation/types';
import { fieldDefault, NumericField } from '../storage/numeric';
import type { Column, NumericColumn } from '../storage/types';
import { holdsTrait } from '../trait/membership';
import { awaitReview, listWaitingReviews, restoreStorage } from '../trait/promotion';
import { record } from '../trait/record';
import { ensureTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { World, WorldContext } from '../world/types';
import { emptyWorld } from '../world/world';
import { copyValue } from './copy';
import { holdListeners, restoreListeners } from './listeners';
import { loadTracking, saveTracking } from './tracking';
import type {
  SaveDefinitions,
  SavedColumns,
  SavedIdentifier,
  SavedOrder,
  SavedRelation,
  SavedSparse,
  SavedTable,
  SavedTrait,
  SavedWorld,
} from './types';

/** The definitions of a save by kind, under the names it knows them by. */
type Named = {
  traits: { name: string; trait: Trait }[];
  /** Tracking modifiers by name, and the name of each by the type its modifiers carry. */
  trackers: Map<string, TrackingModifierFactory<'added' | 'changed'>>;
  trackerNames: Map<string, string>;
};

/**
 * Sorts a set of definitions. A relation and an identifier stand for the trait that backs them,
 * and a machine brings its states under its own name. A tracking modifier is a definition with
 * state in the world, the readers of its queries.
 */
function nameDefinitions(definitions: SaveDefinitions): Named {
  const named: Named = {
    traits: [{ name: 'koota.excluded', trait: IsExcluded }],
    trackers: new Map(),
    trackerNames: new Map(),
  };
  for (const name of Object.keys(definitions)) {
    const definition = definitions[name];
    if (!($internal in definition)) {
      const tracker = definition as TrackingModifierFactory<'added' | 'changed'>;
      named.trackers.set(name, tracker);
      named.trackerNames.set(tracker(IsExcluded).type, name);
      continue;
    }
    if ($relation in definition || $identifier in definition) {
      const trait = (definition as Relation<Trait> | Identifier)[$internal].trait;
      named.traits.push({ name, trait });
      continue;
    }
    const trait = definition as Trait;
    named.traits.push({ name, trait });
    const states = (trait as { states?: Record<string, Trait> }).states;
    if (trait[$internal].kind === 'machine' && states !== undefined) {
      for (const key of Object.keys(states)) {
        named.traits.push({ name: `${name}.${key}`, trait: states[key] });
      }
    }
  }
  return named;
}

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
 * Whether a trait's records hold objects of the app, which a save has to copy so that the saved
 * world and the live one share nothing. A read gives a new record with new tuples, so a record of
 * fields that are numbers, strings, booleans and tuples of those is a copy already.
 */
function holdsObjects(trait: Trait): boolean {
  const schema = trait.schema as unknown;
  if (typeof schema === 'function') return true;
  for (const field of Object.values(schema as Record<string, unknown>)) {
    if (typeof field === 'function') return true;
  }
  return false;
}

/** Reads the records of a trait by entity for a save, as copies where they hold objects. */
function copyRecords(world: World, trait: Trait, entities: Entity[]): unknown[] {
  const copies = holdsObjects(trait);
  return entities.map((entity) => {
    const value = world.get(entity, trait);
    return copies ? copyValue(value) : value;
  });
}

/**
 * Reads what a table holds of one of its traits. A plain trait is read a column at a time: its
 * records in row order where it stores whole records, and otherwise the column of each field as
 * a list of numbers, strings and booleans, with a tuple taking as many places as it has elements.
 * Only a field made by a function holds objects, which are copied.
 */
function copyColumns(world: World, node: Archetype, place: number): SavedColumns {
  const instance = node.instances[place];
  const trait = instance.trait;
  if (!keepsRecords(trait)) return null;
  if (!isPlain(trait)) return copyRecords(world, trait, node.entities);
  const count = node.entities.length;
  const store = instance.store as Column[] | Record<string, Column[]>;
  if (Array.isArray(store)) {
    const records = new Array(count);
    for (let row = 0; row < count; row++) records[row] = copyValue(store[node.id][row]);
    return records;
  }
  const schema = instance.schema as Record<string, unknown>;
  const fields: Record<string, unknown[]> = {};
  let slot = node.columns.starts[place];
  for (const key in store) {
    const length = count * node.columns.strides[slot++];
    const column = store[key][node.id];
    const field = schema[key];
    if (length === 0) fields[key] = [];
    else if (typeof field === 'function') {
      const copies = (fields[key] = new Array(length));
      for (let i = 0; i < length; i++) copies[i] = copyValue(column[i]);
    } else if (field instanceof NumericField) {
      // A list of numbers is carried by JSON, which a typed array is not.
      const numbers = (fields[key] = new Array(length));
      for (let i = 0; i < length; i++) numbers[i] = column[i];
    } else fields[key] = (column as unknown[]).slice(0, length);
  }
  return fields;
}

/**
 * Hands a saved record to a load. A record that holds objects is copied, so a save can be loaded
 * again, and comes back as the trait makes it: the copy fills a record of the trait's defaults,
 * so an object of a class is one again and keeps its methods. The world's own record is filled
 * where it is, so what the app took from the world before the load is still what the world holds.
 */
function reviveRecord(trait: Trait, value: unknown, held?: unknown): unknown {
  if (value === undefined || value === null || !holdsObjects(trait)) return value;
  const copy = copyValue(value);
  if (held !== undefined) return fillRecord(held, copy);
  return trait[$internal].required ? copy : fillRecord(record(trait as never), copy);
}

/**
 * Writes the saved columns of a plain trait into the rows a table has just taken, starting at the
 * row given. An object in a field comes back as a record does, by filling what the field makes.
 */
function writeColumns(
  instance: TraitInstance,
  node: Archetype,
  first: number,
  saved: Exclude<SavedColumns, null>,
  entities: Entity[],
  worldEntity: Entity,
  held: unknown
) {
  const trait = instance.trait;
  if (Array.isArray(saved) !== Array.isArray(instance.store)) {
    return writeRecords(instance, node, first, saved, entities);
  }
  if (Array.isArray(saved)) {
    const column = (instance.store as unknown[][])[node.id];
    for (let row = 0; row < saved.length; row++) {
      const mine = entities[row] === worldEntity ? held : undefined;
      column[first + row] = reviveRecord(trait, saved[row], mine);
    }
    return;
  }
  const store = instance.store as Record<string, Column[]>;
  const schema = instance.schema as Record<string, unknown>;
  const required = trait[$internal].required;
  for (const key in store) {
    const shape = fieldDefault(schema[key]);
    const length = entities.length * (Array.isArray(shape) ? shape.length : 1);
    if (saved[key]?.length !== length) return writeRecords(instance, node, first, saved, entities);
  }
  for (const key in store) {
    const column = store[key][node.id];
    const values = saved[key];
    const field = schema[key];
    const start = first * (values.length / entities.length);
    if (field instanceof NumericField) (column as NumericColumn).set(values as number[], start);
    else if (typeof field !== 'function') {
      for (let i = 0; i < values.length; i++) column[start + i] = values[i] as number;
    } else {
      for (let row = 0; row < values.length; row++) {
        const value = values[row];
        const mine =
          entities[row] === worldEntity ? (held as Record<string, unknown>)?.[key] : undefined;
        if (value === undefined || value === null) column[start + row] = value as never;
        else if (mine !== undefined)
          column[start + row] = fillRecord(mine, copyValue(value)) as never;
        else if (required) column[start + row] = copyValue(value) as never;
        else column[start + row] = fillRecord(field(), copyValue(value)) as never;
      }
    }
  }
}

/**
 * Writes the saved columns of a plain trait whose definition has changed since the save, a record
 * at a time as an add does. A field the save lacks takes its default and one the trait lacks is
 * left out.
 */
function writeRecords(
  instance: TraitInstance,
  node: Archetype,
  first: number,
  saved: Exclude<SavedColumns, null>,
  entities: Entity[]
) {
  const { init, write } = instance.context.rowAccessors!;
  for (let row = 0; row < entities.length; row++) {
    let value: unknown;
    if (Array.isArray(saved)) value = saved[row];
    else {
      const fields: Record<string, unknown> = (value = {});
      for (const key in saved) {
        const stride = saved[key].length / entities.length;
        fields[key] =
          stride === 1 ? saved[key][row] : saved[key].slice(row * stride, (row + 1) * stride);
      }
    }
    write?.(instance.store, node.id, first + row, init(reviveRecord(instance.trait, value)));
  }
}

/**
 * Fills an object with what was saved and returns it. A copy carries a plain object for every
 * object but the built in ones, so a plain object stands for whatever the trait made in its place
 * and anything else is taken as it is.
 */
function fillRecord(made: unknown, saved: unknown): unknown {
  if (made === null || typeof made !== 'object' || saved === null || typeof saved !== 'object') {
    return saved;
  }
  if (Object.getPrototypeOf(saved) !== Object.prototype) return saved;
  const into = made as Record<string, unknown>;
  const from = saved as Record<string, unknown>;
  for (const key of Object.keys(from)) into[key] = fillRecord(into[key], from[key]);
  if (Object.getPrototypeOf(made) === Object.prototype) {
    for (const key of Object.keys(into)) if (!(key in from)) delete into[key];
  }
  return into;
}

/**
 * Whether a trait stays out of a save when no definition names it. A trait declared to be stored
 * by entity leaves no mark on the tables, so a world is the same world with or without it. That
 * is where a frontend keeps what it mounts.
 */
function staysOut(instance: TraitInstance): boolean {
  const context = instance.context;
  return (
    !instance.splits &&
    context.pinned &&
    context.kind === 'trait' &&
    context.relation === null &&
    context.identifier === undefined &&
    !isOrderedTrait(instance.trait)
  );
}

function assertAtRest(ctx: WorldContext, operation: string) {
  if (ctx.deferDepth !== 0 || ctx.walkDepth !== 0) {
    throw new Error(`Koota: [SAVE_AT_REST] A world can ${operation} only between its changes.`);
  }
}

/**
 * Saves what a world holds as plain data. Every trait an entity holds needs a name, so a save
 * is never silently partial. The one kind that stays out is a trait declared to be stored by
 * entity, which is where a frontend keeps what it mounts.
 */
export function saveWorld(world: World, definitions: SaveDefinitions): SavedWorld {
  const ctx = world[$internal];
  assertAtRest(ctx, 'be saved');
  const named = nameDefinitions(definitions);
  const names = new Map<Trait, string>();
  for (const { name, trait } of named.traits) names.set(trait, name);

  const traits: SavedTrait[] = [];
  const places = new Map<TraitInstance, number>();
  const sparseInstances: TraitInstance[] = [];
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait.id]!;
    if (!instance.splits) sparseInstances.push(instance);
    const name = names.get(trait);
    if (name === undefined) continue;
    places.set(instance, traits.length);
    traits.push({
      name,
      storage: instance.context.storage,
      removes: instance.removes,
      reviewAt: instance.reviewAt,
      removesWindow: instance.removesWindow,
    });
  }
  const placeOf = (instance: TraitInstance): number => {
    const place = places.get(instance);
    if (place !== undefined) return place;
    const { trait } = instance;
    throw new Error(
      `Koota: [SAVE_UNNAMED] An entity holds a trait the save has no name for. Trait ${trait.meta?.name ?? trait.id}.`
    );
  };

  const index = ctx.entityIndex;
  const tables: SavedTable[] = [];
  for (const node of ctx.archetypes.nodes) {
    const entities = node.entities.slice();
    // A table of a trait nobody named is saved only if it has rows, which then throws.
    if (entities.length === 0 && node.instances.some((instance) => !places.has(instance))) continue;
    const table: SavedTable = { traits: [], entities, values: [] };
    for (let i = 0; i < node.instances.length; i++) {
      table.traits.push(placeOf(node.instances[i]));
      table.values.push(copyColumns(world, node, i));
    }
    tables.push(table);
  }

  const alive = index.dense.slice(0, index.aliveCount);
  const sparse: SavedSparse[] = [];
  for (const instance of sparseInstances) {
    if (!places.has(instance) && staysOut(instance)) continue;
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
    version: 1,
    traits,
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
    tracking: saveTracking(ctx, places, { names, trackers: named.trackerNames }),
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
 * the tables and their rows come back in the order they had.
 */
export function loadWorld(world: World, saved: SavedWorld, definitions: SaveDefinitions) {
  const ctx = world[$internal];
  assertAtRest(ctx, 'load');
  const named = nameDefinitions(definitions);
  const byName = new Map<string, Trait>();
  for (const { name, trait } of named.traits) byName.set(name, trait);
  const isNamed = new Set(byName.values());
  const traits = saved.traits.map(({ name }) => {
    const trait = byName.get(name);
    if (trait === undefined) {
      throw new Error(
        `Koota: [LOAD_UNNAMED] The save holds a trait no definition is named for. ${name}.`
      );
    }
    return trait;
  });

  // A trait the definitions do not name and that stays out of a save stays on every entity that
  // is alive on both sides of the load. The world entity is the world's on both.
  const staying: { trait: Trait; entity: Entity; value: unknown }[] = [];
  const survives = new Set(saved.handles.slice(0, saved.alive));
  for (const trait of ctx.traits) {
    const instance = ctx.traitInstances[trait.id]!;
    if (isNamed.has(trait)) continue;
    if (!staysOut(instance)) continue;
    const live = ctx.entityIndex;
    for (let i = 0; i < live.aliveCount; i++) {
      const entity = live.dense[i];
      if (!holdsTrait(ctx, getEntityId(entity), instance)) continue;
      const after = entity === ctx.worldEntity ? saved.worldEntity : entity;
      if (!survives.has(after)) continue;
      staying.push({ trait, entity: after, value: world.get(entity, trait) });
    }
  }

  const held = holdListeners(ctx);
  // The records of the world's own traits that hold objects, which a load fills where they are.
  const own = new Map<Trait, unknown>();
  for (const trait of traits) {
    if (keepsRecords(trait) && holdsObjects(trait) && world.has(trait)) {
      own.set(trait, world.get(trait));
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
              reviveRecord(traits[place], values[i]?.[j] ?? undefined) as never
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
  const configure = (trait: Trait, entity: Entity, value: unknown, out: ConfigurableTrait[]) => {
    const pairs = pairsOf.get(trait);
    if (pairs !== undefined) {
      const list = pairs.get(entity);
      if (list !== undefined) for (const pair of list) out.push(pair);
    } else if (value === undefined || value === null) out.push(trait as ConfigurableTrait);
    else {
      const held = entity === saved.worldEntity ? own.get(trait) : undefined;
      out.push([trait, reviveRecord(trait, value, held)] as ConfigurableTrait);
    }
  };
  for (const { trait: place, entities, values } of saved.sparse) {
    const list: ConfigurableTrait[] = [];
    for (let i = 0; i < entities.length; i++) {
      list.length = 0;
      configure(traits[place], entities[i], values?.[i], list);
      for (const config of list) extend(entities[i], config);
    }
  }

  for (const { trait, entity, value } of staying) {
    ensureTraitInstance(ctx, trait);
    extend(entity, (keepsRecords(trait) ? [trait, value] : trait) as ConfigurableTrait);
  }

  // A table is made when the saved world made it, whether or not it has rows now.
  const graph = ctx.archetypes;
  graph.reviewNodes = Infinity;
  const nodes = saved.tables.map((table) =>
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
  for (let t = 0; t < saved.tables.length; t++) {
    const table = saved.tables[t];
    const node = nodes[t];
    const first = placeRows(graph, node, table.entities);
    const rest: number[] = [];
    for (let i = 0; i < table.traits.length; i++) {
      const trait = traits[table.traits[i]];
      if (!isPlain(trait)) {
        rest.push(i);
        continue;
      }
      const instance = instances[table.traits[i]];
      const values = table.values[i];
      if (values !== null && table.entities.length !== 0) {
        writeColumns(
          instance,
          node,
          first,
          values,
          table.entities,
          saved.worldEntity,
          own.get(trait)
        );
      }
      instance.version++;
    }
    for (let row = 0; row < table.entities.length; row++) {
      const entity = table.entities[row];
      configs.length = 0;
      for (const i of rest) {
        const values = table.values[i] as unknown[] | null;
        configure(traits[table.traits[i]], entity, values?.[row], configs);
      }
      const more = extras.get(entity);
      if (more !== undefined) for (const config of more) configs.push(config);
      if (configs.length !== 0) completeLoadedEntity(ctx, entity, configs, node);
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
  loadTracking(ctx, saved.tracking, instances, byName, named.trackers as never);
  restoreListeners(ctx, held);
}
