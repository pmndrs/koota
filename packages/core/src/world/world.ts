import { createArchetypeGraph } from '../archetype/graph';
import { requestGraphFragmentationReview } from '../trait/promotion';
import { growEntityRows } from '../archetype/entity-rows';
import { createArchetypeSpace, releaseArchetypes, sharedRows, sharedSpace } from '../archetype/space';
import { clearSpawnPlans, createSpawnPlans } from '../entity/spawn-plan';
import { assertsEnabled } from '../build-flags';
import { createWriteBatch } from '../command/batch';
import { assertOutsideDefer, beginDefer, endDefer, runDeferred } from '../command/buffer';
import { createSettledCallback } from '../command/settled';
import { applyDestroyEntity, destroyEntity } from '../entity/destroy';
import { canBatchDestroy } from '../entity/destroy-batch';
import {
  assertEntityAllocated,
  createEntityIndex,
  createEntityNotAliveError,
  getAliveEntities,
  isEntityAlive,
  releaseOwnedPages,
} from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { subscribeEntityDestroy, subscribeEntitySpawn } from '../entity/hooks';
import { installEntityMethods } from '../entity/methods';
import { closedAllocator, createPageAllocator, sharedAllocator } from '../entity/page-allocator';
import { spawnEntity, spawnMany, spawnWorldEntity } from '../entity/spawn';
import { compileSpawner } from '../entity/spawner';
import type { Entity, PageAllocator } from '../entity/types';
import type { Subscriber } from '../hook/types';
import { lookupAllIdentifiers, lookupIdentifier } from '../identifier/lookup';
import { lookupArgumentsScope, lookupScopedKey, lookupScopeStart } from '../identifier/scope';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { compileFunction } from '../compile-function';
import { createEntityReader } from '../storage/entity-reader';
import { $entity, $instances, $internal, $movedRead, $movedWrite, $read, $write } from '../internal';
import { subscribeTransition } from '../machine/hooks';
import type { Machine, TransitionSubscriber } from '../machine/types';
import { dropQuerySubscriptions, subscribeEnter, subscribeExit } from '../query/hooks';
import { clearQueryResults } from '../query/membership';
import { holdsInTables, renewQueryLookups } from '../query/archetypes';
import { relocateQueries } from '../query/sources';
import { createQueryStore } from '../query/store';
import { IsExcluded } from '../query/terms';
import type { Query, QueryParameter, QueryUnsubscriber } from '../query/types';
import { dropPairNotes, dropQueryEvents } from '../query/updates';
import { createInlineNode } from '../query/registry';
import { query, queryFirst, runTargetQuery, runTargetQueryFirst } from '../query/view';
import { getRelationPairRecord, setRelationPairRecord } from '../relation/pairs';
import { releaseWorldTargetPages } from '../relation/target-pages';
import { getFirstRelationTarget, getRelationTargets } from '../relation/targets';
import type { Relation, RelationPair } from '../relation/types';
import { endResolutions } from '../resolution';
import { resolveSharedSetValue } from '../storage/entity-access';
import type { EntityAccess } from '../storage/types';
import {
  notifyChangeSubscribers,
  subscribeAdd,
  subscribeChange,
  subscribeRemove,
  subscribeTraitRegister,
} from '../trait/hooks';
import { addManyTraits, addOneTrait, addTrait, upsertTrait } from '../trait/add';
import { hasSharedTrait, hasTrait } from '../trait/has';
import { clearMaskPages, growMaskTables, releaseMaskSlots } from '../trait/mask-table';
import { releaseSharedRecords } from '../trait/shared-records';
import { holdsTrait } from '../trait/membership';
import { getTrait, getTraitRecord, setTrait, setTraitChanged, setTraitRecord } from '../trait/record';
import { clearTraitInstances } from '../trait/registry';
import { removeManyTraits, removeOneTrait, removeTrait } from '../trait/remove';
import type { ConfigurableTrait, Trait, TraitHookInput } from '../trait/types';
import { settleWorld } from './settle';
import type { World, WorldContext } from './types';

let nextWorldId = 0;

/**
 * Creates a world whose entities carry methods, so entity.get(Position) works without the world
 * at hand. Worlds created here share one id space, which is how a method finds the world that
 * owns its entity. That table holds a world until it is destroyed.
 *
 * The world starts with the traits it is given, as if they were added to it right after.
 */
export function createWorld(...traits: ConfigurableTrait[]): World {
  installEntityMethods();
  return createWorldWithAllocator(sharedAllocator, traits);
}

/**
 * Creates a world that owns its allocator. Nothing outside the world refers to it, so dropping
 * the last reference frees it. Its entities carry no methods and only mean something to this
 * world. A program must not mix these with worlds from createWorld, since an entity method
 * cannot tell the two apart and reaches whichever shared world holds that id.
 */
export function createIsolatedWorld(...traits: ConfigurableTrait[]): World {
  return createWorldWithAllocator(createPageAllocator([]), traits);
}

/** The allocator decides where entity ids come from, shared between worlds or owned by this one. */
function createWorldWithAllocator(allocator: PageAllocator, traits: ConfigurableTrait[]): World {
  const ctx = createWorldContext(allocator);
  const id = nextWorldId++;
  // Every world has the same properties in the same order, so all worlds share one hidden class.
  const world: World = Object.create(worldMethods, {
    [$internal]: { value: ctx },
    [$entity]: { value: getDirectEntity(ctx), writable: true },
    [$instances]: { value: ctx.traitInstances },
    id: { value: id, enumerable: true },
    traits: { value: ctx.traits, enumerable: true },
    entities: { get: getEntities, enumerable: true },
  });
  world.add(...traits);
  return world;
}

/** The code the Vite plugin puts in place of world.has(entity). It is no public API. */
export function hasEntity(world: World, entity: Entity): boolean {
  return isEntityAlive(world[$internal].entityIndex, entity);
}

/**
 * The code the Vite plugin calls where world.get(Trait) has no record at hand. A world holds the
 * record of such a trait by reference, so what is read stays the answer until the trait is next
 * written or the world gains or loses it, which the version of the trait in the world tells. The
 * record is kept beside that version, and the code takes it from there for as long as the two
 * agree. It is no public API.
 */
export function createWorldReader(
  trait: Trait,
  written: (entity: Entity) => unknown,
  optional: boolean
): (world: World) => unknown {
  const read = createEntityReader(trait, written, optional);
  // Each trait gets a function of its own, so V8 sees one reader in it and can build it in.
  return compileFunction(
    'read',
    'trait',
    '$entity',
    '$instances',
    `// ${trait.id} own
    return function (world) {
      const entity = world[$entity];
      const value = typeof entity === 'number' ? read(entity) : world.get(trait);
      const instance = world[$instances][${trait.id}];
      // A hot edit can make the record one that is copied for each read, which is not kept.
      if (instance !== undefined && value !== undefined && instance.context.type === 'aos') {
        instance.own = value;
        instance.ownAt = instance.version;
      }
      return value;
    };`
  )(read, trait, $entity, $instances) as (world: World) => unknown;
}

/**
 * The entity compiled code asks in place of the world. Only a world that shares its rows with the
 * entity methods has one, and none has while assertions are on, since a world then checks more
 * than an entity can.
 */
function getDirectEntity(ctx: WorldContext): Entity | null {
  return assertsEnabled || ctx.archetypes.rows !== sharedRows ? null : ctx.worldEntity;
}

function createWorldContext(allocator: PageAllocator): WorldContext {
  const ctx = {
    entityIndex: null! as ReturnType<typeof createEntityIndex>,
    entityMasks: [],
    archetypes: createArchetypeGraph(
      allocator === sharedAllocator ? sharedSpace : createArchetypeSpace()
    ),
    pageLimit: 0,
    traitInstances: [],
    traitsByBit: [],
    removalWords: [],
    removalWordsAt: -1,
    traits: new Set<Trait>(),
    relations: [],
    queriesHashMap: new Map(),
    inlineQueries: createInlineNode(),
    queryInstances: [],
    listBindings: [],
    actionInstances: [],
    system: null,
    systemWatcher: null,
    round: 0,
    systemRounds: [],
    notQueries: [],
    unlistedQueries: [],
    archetypeHandles: [],
    moveId: 0,
    destroyId: 0,
    moveFlips: [],
    dyingHeld: [],
    dyingTraits: [],
    dyingCount: 0,
    dyingNeedsBatch: false,
    dyingOwnsTargets: false,
    subscribedQueryCount: 0,
    queryRoot: undefined,
    pendingQueries: [],
    queryEvents: [],
    queryEventCount: 0,
    trackingRevision: 0,
    reads: 1,
    targetQueries: [],
    pendingShapes: [],
    pairNotes: [],
    commands: [],
    commandCount: 0,
    reservedKeys: [],
    reservedKeyCount: 0,
    pendingScopes: [],
    unsettled: false,
    pendingGraphReview: undefined,
    atRest: [],
    atChange: [],
    changeMark: 0,
    destroyQueue: [],
    targetFlags: [],
    destroying: undefined,
    worldEntity: null,
    destroyed: false,
    entitySubscribedInstances: new Set(),
    deferDepth: 0,
    scopeDepth: 0,
    writeBatch: createWriteBatch(),
    spawnPlans: createSpawnPlans(),
    settledQueue: [],
    settledCount: 0,
    settledPass: 0,
    settle: settleWorld,
    createQueryStore,
    runTargetQuery,
    runTargetQueryFirst,
    compileSpawner,
    holdsInTables,
    relocateQueries,
    renewQueryLookups,
    entitySpawnSubscriptions: new Set(),
    entityDestroySubscriptions: new Set(),
    traitRegisterSubscriptions: new Set(),
  } as WorldContext;

  ctx.archetypes.onReview = () => requestGraphFragmentationReview(ctx);
  ctx.archetypes.onLayoutChange = () => clearSpawnPlans(ctx.spawnPlans);
  ctx.entityIndex = createEntityIndex(
    allocator,
    ctx,
    initEntityPage,
    requestGraphFragmentationReview
  );
  ctx.worldEntity = spawnWorldEntity(ctx);

  return ctx;
}

function getEntities(this: World): Entity[] {
  return getAliveEntities(this[$internal].entityIndex);
}

/** The forms of world.has other than an entity and a trait. */
function hasOtherForm(
  ctx: WorldContext,
  target: Entity | Trait | RelationPair | Identifier | IdentifierPair,
  trait: Trait | RelationPair | Identifier | IdentifierPair | undefined,
  count: number
): boolean {
  if (typeof target !== 'number') return hasWorldTrait(ctx, target);
  // A lone entity is a liveness check. Assertions count the arguments, so a trait that is
  // undefined by mistake reaches the trait check and throws.
  if (trait === undefined && (!assertsEnabled || count === 1)) {
    return isEntityAlive(ctx.entityIndex, target);
  }
  return hasTrait(ctx, target, trait!);
}

/** Membership check for isolated worlds whose rows are not the shared ones. */
function hasIsolatedTrait(ctx: WorldContext, entity: Entity, trait: Trait): boolean {
  const instance = ctx.traitInstances[trait.id];
  return instance !== undefined && holdsTrait(ctx, getEntityId(entity), instance);
}

function getOtherForm(
  ctx: WorldContext,
  first: Entity | Trait,
  second: Trait | RelationPair | Record<string, unknown> | undefined,
  out: Record<string, unknown> | undefined
) {
  if (typeof first !== 'number') {
    return getWorldTrait(ctx, first, second as Record<string, unknown> | undefined);
  }
  return getRelationPairRecord(ctx, first, second as RelationPair, out);
}

function getTraitSlow(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait,
  out: Record<string, unknown> | undefined
) {
  return getTraitRecord(ctx, entity, trait, out);
}

function setOtherForm(ctx: WorldContext, first: Entity | Trait, second: any, value: any) {
  if (typeof first !== 'number') return setWorldTrait(ctx, first, second);
  return setRelationPairRecord(ctx, first, second, value);
}

function setTraitSlow(ctx: WorldContext, entity: Entity, trait: Trait, value: any) {
  setTraitRecord(ctx, entity, trait, value);
}

/**
 * The methods of every world. They are one set of functions that find the context through the
 * world they are called on, so a call site that serves several worlds still sees one function.
 * A method must be called on its world and does not work once detached from it. Every entity
 * operation takes the entity first. Without one it applies to the world itself.
 */
const worldMethods: ThisType<World> = {
  spawn(...spawnTraits: ConfigurableTrait[]): Entity {
    const ctx = this[$internal];
    if (spawnTraits.length === 1) return spawnEntity(ctx, spawnTraits[0]);
    if (spawnTraits.length === 0) return spawnEntity(ctx);
    return spawnMany(ctx, ...spawnTraits);
  },

  defer<T>(fn: () => T): T {
    return runDeferred(this[$internal], fn);
  },

  whenSettled(update: () => void): () => void {
    return createSettledCallback(this[$internal], update);
  },

  // Only the single key form is spliced in. A larger method stops inlining into callers and
  // the key pair then escapes into a real allocation.
  lookup(start: IdentifierPair | Entity, second?: IdentifierPair): Entity | undefined {
    const ctx = this[$internal];
    if (second === undefined) {
      return typeof start === 'number' ? undefined : lookupIdentifier(ctx, start);
    }
    if (arguments.length === 2) return lookupScopedKey(ctx, start, second);
    return lookupArgumentsScope(ctx, arguments, arguments.length);
  },

  lookupAll(start: IdentifierPair | Entity, second?: IdentifierPair): Entity[] {
    const ctx = this[$internal];
    if (second === undefined) {
      return typeof start === 'number' ? [] : lookupAllIdentifiers(ctx, start, undefined);
    }
    const last = arguments.length - 1;
    const scope =
      last === 1 ? lookupScopeStart(ctx, start) : lookupArgumentsScope(ctx, arguments, last);
    return scope === undefined
      ? []
      : lookupAllIdentifiers(ctx, arguments[last] as IdentifierPair, scope);
  },

  has: assertsEnabled
    ? function has(
        this: World,
        target: Entity | Trait | RelationPair | Identifier | IdentifierPair,
        trait?: Trait | RelationPair | Identifier | IdentifierPair
      ): boolean {
        const ctx = this[$internal];
        if (typeof target === 'number' && typeof trait === 'function') {
          assertEntityAllocated(ctx, target);
          const instance = ctx.traitInstances[(trait as Trait).id];
          if (instance === undefined) return false;
          return holdsTrait(ctx, getEntityId(target), instance);
        }
        return hasOtherForm(ctx, target, trait, arguments.length);
      }
    : function has(
        this: World,
        target: Entity | Trait | RelationPair | Identifier | IdentifierPair,
        trait?: Trait | RelationPair | Identifier | IdentifierPair
      ): boolean {
        const ctx = this[$internal];
        // An entity and a trait is the common form, so it is handled here and the rest is kept out
        // of this function to leave its callers room to inline it.
        if (typeof target === 'number' && typeof trait === 'function') {
          if (ctx.archetypes.rows === sharedRows) return hasSharedTrait(target, trait as Trait);
          return hasIsolatedTrait(ctx, target, trait as Trait);
        }
        return hasOtherForm(ctx, target, trait, 1);
      },

  add(first?: Entity | ConfigurableTrait, ...traits: ConfigurableTrait[]) {
    const ctx = this[$internal];
    if (typeof first === 'number') {
      if (traits.length === 1) addOneTrait(ctx, first, traits[0]);
      else addManyTraits(ctx, first, traits);
    } else addWorldTrait(ctx, first, traits);
  },

  upsert(first: Entity | Trait, second: any, value?: any) {
    const ctx = this[$internal];
    if (typeof first === 'number') upsertTrait(ctx, first, second, value);
    else upsertWorldTrait(ctx, first, second);
  },

  remove(
    first?: Entity | Trait | RelationPair | Identifier | IdentifierPair,
    ...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]
  ) {
    const ctx = this[$internal];
    if (typeof first === 'number') {
      if (ctx.destroyed) return;
      if (traits.length === 1) removeOneTrait(ctx, first, traits[0]);
      else removeManyTraits(ctx, first, traits);
    } else removeWorldTrait(ctx, first, traits);
  },

  get(
    first: Entity | Trait,
    second?: Trait | RelationPair | Record<string, unknown>,
    out?: Record<string, unknown>
  ) {
    const ctx = this[$internal];
    if (typeof first !== 'number' || typeof second !== 'function') {
      return getOtherForm(ctx, first, second, out);
    }
    if (!assertsEnabled && ctx.archetypes.rows === sharedRows) {
      const data = ctx.traitInstances[(second as Trait).id];
      if (data === undefined) return undefined;
      const eid = getEntityId(first);
      // A trait can move to sparse storage in one world and stay in tables in another.
      const moved = (second as EntityAccess)[$movedRead];
      if (moved !== undefined && !data.splits) return moved(eid, out);
      const read = (second as EntityAccess)[$read];
      if (read !== undefined) return read(eid, out);
    }
    return getTraitSlow(ctx, first, second, out);
  },

  set(first: Entity | Trait, second: any, value?: any) {
    const ctx = this[$internal];
    if (typeof first !== 'number' || typeof second !== 'function') {
      return setOtherForm(ctx, first, second, value);
    }
    if (!assertsEnabled && ctx.archetypes.rows === sharedRows) {
      const data = ctx.traitInstances[(second as Trait).id];
      if (data === undefined) return;
      const eid = getEntityId(first);
      const write = (second as EntityAccess)[$write];
      if (write !== undefined) {
        const next =
          typeof value === 'function'
            ? resolveSharedSetValue(second as EntityAccess, eid, data.splits, value)
            : value;
        const moved = (second as EntityAccess)[$movedWrite];
        if (moved !== undefined && !data.splits) moved(eid, next);
        else write(eid, next);
        data.version++;
        if (data.watched) {
          notifyChangeSubscribers(ctx, first, data, undefined);
        }
        return;
      }
    }
    setTraitSlow(ctx, first, second, value);
  },

  markChanged(first: Entity | Trait, trait?: Trait) {
    const ctx = this[$internal];
    if (typeof first === 'number') setTraitChanged(ctx, first, trait!);
    else setWorldTraitChanged(ctx, first);
  },

  targetFor(entity: Entity, relation: Relation<Trait>) {
    return getFirstRelationTarget(this[$internal], relation, entity);
  },

  targetsFor(entity: Entity, relation: Relation<Trait>) {
    return getRelationTargets(this[$internal], relation, entity);
  },

  // The argument count tells the two forms apart, so an undefined entity never destroys the world.
  destroy(entity?: Entity) {
    const ctx = this[$internal];
    if (typeof entity === 'number') {
      destroyEntity(ctx, entity);
      return;
    }
    if (arguments.length !== 0) throw createEntityNotAliveError(entity!);
    // Destroying is final. A second call finds nothing left to do.
    if (ctx.destroyed) return;
    assertOutsideDefer(ctx, 'world.destroy');
    clearWorld(this, false);
  },

  reset() {
    const ctx = this[$internal];
    assertNotDestroyed(ctx);
    assertOutsideDefer(ctx, 'world.reset');
    clearWorld(this, true);
  },

  query,

  queryFirst,

  onEnter(
    args: Query<QueryParameter[]> | QueryParameter[],
    callback: (entity: Entity) => void
  ): QueryUnsubscriber {
    return subscribeEnter(this[$internal], args, callback);
  },

  onExit(
    args: Query<QueryParameter[]> | QueryParameter[],
    callback: (entity: Entity) => void
  ): QueryUnsubscriber {
    return subscribeExit(this[$internal], args, callback);
  },

  onAdd(first: Entity | TraitHookInput, second: any, callback?: Subscriber<any>): QueryUnsubscriber {
    return subscribe(this[$internal], subscribeAdd, first, second, callback);
  },

  onRemove(
    first: Entity | TraitHookInput,
    second: any,
    callback?: Subscriber<any>
  ): QueryUnsubscriber {
    return subscribe(this[$internal], subscribeRemove, first, second, callback);
  },

  onChange(
    first: Entity | TraitHookInput,
    second: any,
    callback?: Subscriber<any>
  ): QueryUnsubscriber {
    return subscribe(this[$internal], subscribeChange, first, second, callback);
  },

  onTransition(first: Entity | Machine, second: any, callback?: TransitionSubscriber) {
    const ctx = this[$internal];
    if (typeof first === 'number') return subscribeTransition(ctx, second, callback!, first);
    return subscribeTransition(ctx, first, second);
  },

  onEntitySpawn(callback: (entity: Entity) => void): QueryUnsubscriber {
    return subscribeEntitySpawn(this[$internal], callback);
  },

  onEntityDestroy(callback: (entity: Entity) => void): QueryUnsubscriber {
    return subscribeEntityDestroy(this[$internal], callback);
  },

  onTraitRegister(callback: (trait: Trait) => void): QueryUnsubscriber {
    return subscribeTraitRegister(this[$internal], callback);
  },
};

/** A leased page is ready for its first row before the allocator returns any of its ids. */
function initEntityPage(ctx: WorldContext, page: number) {
  if (page >= ctx.pageLimit) {
    ctx.pageLimit = page + 1;
    growMaskTables(ctx, ctx.pageLimit);
  }
  growEntityRows(ctx.archetypes.rows, page + 1);
}

/** An isolated world owns its tables outright. A retained view can still refer to its stores. */
function releaseIsolatedStores(ctx: WorldContext) {
  const graph = ctx.archetypes;
  graph.byId.length = 1;
  graph.rows.at = new Uint32Array(0);
  graph.space.tables.clear();
  for (const trait of ctx.traits) {
    const store = ctx.traitInstances[trait.id]!.store;
    if (Array.isArray(store)) store.length = 0;
    else for (const key in store) store[key].length = 0;
  }
}

/**
 * Destroys every entity, then drops every trait instance, query and hook. Reset then starts over
 * with a new world entity, as a world that was just created.
 */
function clearWorld(world: World, recreate: boolean) {
  const ctx = world[$internal];
  beginDefer(ctx);
  try {
    ctx.pendingGraphReview = undefined;
    ctx.atRest.length = 0;
    ctx.atChange.length = 0;
    ctx.reservedKeys = [];
    ctx.reservedKeyCount = 0;
    ctx.pendingScopes = [];
    if (!canBatchDestroy(ctx)) {
      let checkSettled = true;
      const worldEntity = ctx.worldEntity!;
      for (const entity of getAliveEntities(ctx.entityIndex)) {
        if (entity === worldEntity) continue;
        applyDestroyEntity(ctx, entity);
        if (checkSettled && ctx.settledCount !== 0) {
          checkSettled = false;
          if (canBatchDestroy(ctx)) break;
        }
      }
      // The world entity goes last, so a hook can read world traits while the rest is destroyed.
      // The events still waiting are for entities that are gone, and its destroy would deliver them.
      dropQueryEvents(ctx);
      applyDestroyEntity(ctx, worldEntity);
    }
    ctx.entityIndex.aliveCount = ctx.entityIndex.allocatedCount = 0;

    // Clear shared pages before their ids can be leased by another world.
    releaseWorldTargetPages(ctx);
    const shared = ctx.entityIndex.allocator === sharedAllocator;
    if (shared) {
      clearMaskPages(ctx.entityMasks, ctx.entityIndex.ownedPages);
      releaseSharedRecords(ctx.traits, ctx.traitInstances, ctx.entityIndex.ownedPages);
      releaseArchetypes(ctx.archetypes, ctx.entityIndex.ownedPages);
      // Every shared world registers IsExcluded for its world entity.
      releaseMaskSlots(ctx.traits, ctx.traitInstances, IsExcluded[$internal].sharedMask.users === 1);
      // Reset leases its pages again and grows the new tables to match.
      if (recreate) ctx.pageLimit = 0;
    } else releaseIsolatedStores(ctx);
    ctx.entityMasks = [];
    ctx.traitsByBit = [];
    ctx.removalWords = [];
    ctx.removalWordsAt = -1;

    // A destroyed isolated world discards its allocator, so no page will be leased again.
    if (shared || recreate) releaseOwnedPages(ctx.entityIndex);
    ctx.entityIndex = createEntityIndex(
      recreate ? ctx.entityIndex.allocator : closedAllocator,
      ctx,
      initEntityPage,
      requestGraphFragmentationReview
    );

    for (const query of ctx.queriesHashMap.values()) {
      dropQuerySubscriptions(query);
      clearQueryResults(query);
      query.inlineNodes = null;
      if (query.cleanup === null) continue;
      for (let i = 0; i < query.cleanup.length; i++) query.cleanup[i]();
    }

    clearTraitInstances(ctx);
    ctx.dyingTraits.length = 0;
    ctx.dyingCount = 0;
    ctx.dyingHeld.length = 0;
    ctx.round = 0;
    ctx.systemRounds = [];
    clearSpawnPlans(ctx.spawnPlans);
    if (recreate) {
      // A world with ids of its own starts over with a space of its own.
      ctx.archetypes = createArchetypeGraph(shared ? sharedSpace : createArchetypeSpace());
      ctx.archetypes.onReview = () => requestGraphFragmentationReview(ctx);
      ctx.archetypes.onLayoutChange = () => clearSpawnPlans(ctx.spawnPlans);
      ctx.writeBatch = createWriteBatch();
    } else {
      // A destroyed world keeps no archetype id another world could use. Clear in place to avoid
      // allocating a fresh graph only to release it immediately.
      const graph = ctx.archetypes;
      graph.root = graph.byId[0];
      graph.nodes.length = 0;
      graph.byKey.clear();
      graph.created.length = 0;
      graph.marked.length = 0;
      graph.leaving = undefined;
      graph.leavingId = -1;
      const batch = ctx.writeBatch;
      batch.traits.length = 0;
      batch.flipped.length = 0;
      batch.updates.length = 0;
      batch.hooks.length = 0;
      batch.lentTraits = undefined;
      batch.lentValues = undefined;
    }
    // A place in the code that kept a query of this world knows the world by this node.
    ctx.inlineQueries = createInlineNode();
    endResolutions();
    ctx.traits.clear();
    ctx.relations.length = 0;

    ctx.queriesHashMap.clear();
    dropQueryEvents(ctx);
    ctx.queryInstances.length = 0;
    ctx.listBindings.length = 0;
    ctx.actionInstances.length = 0;
    ctx.notQueries.length = 0;
    ctx.unlistedQueries.length = 0;
    ctx.archetypeHandles.length = 0;
    ctx.targetQueries.length = 0;
    dropPairNotes(ctx);
    ctx.targetFlags.length = 0;

    // Every hook goes with what it was subscribed to, so the world is as a new one.
    ctx.entitySubscribedInstances.clear();
    ctx.entitySpawnSubscriptions.clear();
    ctx.entityDestroySubscriptions.clear();
    ctx.traitRegisterSubscriptions.clear();

    // A destroyed world has no world entity, so it holds no page another world could use.
    ctx.worldEntity = recreate ? spawnWorldEntity(ctx) : null;
    world[$entity] = getDirectEntity(ctx);
    ctx.destroyed = !recreate;
  } finally {
    endDefer(ctx);
  }
}

// The forms without an entity apply to the world entity. They stay out of line so the entity
// forms above keep their inlining budget. A destroyed world has no world entity, so reads and
// removals find nothing and writes throw.
function assertNotDestroyed(ctx: WorldContext) {
  if (ctx.destroyed) throw new Error('Koota: The world was destroyed.');
}

function getWorldEntity(ctx: WorldContext): Entity {
  assertNotDestroyed(ctx);
  return ctx.worldEntity!;
}

/**
 * A missing entity lands in the world forms, where its place is taken by a trait. Report it as
 * the dead entity it is instead of applying the call to the world.
 */
function assertTrait(trait: unknown) {
  if (trait == null) throw createEntityNotAliveError(trait as unknown as Entity);
}

/**
 * Adding or removing nothing is allowed. An undefined followed by traits is a missing entity.
 * Returns whether there is work to do.
 */
function assertTraitOrEmpty(first: unknown, rest: unknown[]): boolean {
  if (first != null) return true;
  if (rest.length !== 0) throw createEntityNotAliveError(first as unknown as Entity);
  return false;
}

function hasWorldTrait(
  ctx: WorldContext,
  trait: Trait | RelationPair | Identifier | IdentifierPair
): boolean {
  assertTrait(trait);
  return ctx.worldEntity !== null && hasTrait(ctx, ctx.worldEntity, trait);
}

function addWorldTrait(
  ctx: WorldContext,
  first: ConfigurableTrait | undefined,
  traits: ConfigurableTrait[]
) {
  if (!assertTraitOrEmpty(first, traits)) return;
  traits.unshift(first!);
  addTrait(ctx, getWorldEntity(ctx), traits);
}

function upsertWorldTrait(ctx: WorldContext, trait: Trait, value: any) {
  assertTrait(trait);
  upsertTrait(ctx, getWorldEntity(ctx), trait, value);
}

function removeWorldTrait(
  ctx: WorldContext,
  first: Trait | RelationPair | Identifier | IdentifierPair | undefined,
  traits: (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  if (!assertTraitOrEmpty(first, traits) || ctx.worldEntity === null) return;
  traits.unshift(first!);
  removeTrait(ctx, ctx.worldEntity, traits);
}

function getWorldTrait(ctx: WorldContext, trait: Trait, out: Record<string, unknown> | undefined) {
  assertTrait(trait);
  return ctx.worldEntity === null ? undefined : getTrait(ctx, ctx.worldEntity, trait, out);
}

function setWorldTraitChanged(ctx: WorldContext, trait: Trait) {
  assertTrait(trait);
  if (ctx.worldEntity !== null) setTraitChanged(ctx, ctx.worldEntity, trait);
}

function setWorldTrait(ctx: WorldContext, trait: Trait, value: any) {
  assertTrait(trait);
  setTrait(ctx, getWorldEntity(ctx), trait, value);
}

/** Attaches to a trait hook for every entity, or for one when an entity comes first. */
function subscribe(
  ctx: WorldContext,
  attach: typeof subscribeAdd,
  first: Entity | TraitHookInput,
  second: TraitHookInput | Subscriber<any>,
  callback: Subscriber<any> | undefined
): QueryUnsubscriber {
  if (typeof first === 'number') {
    return attach(ctx, first, second as TraitHookInput, callback!);
  }
  assertTrait(first);
  return attach(ctx, undefined, first, second as Subscriber<any>);
}
