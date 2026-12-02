import { createArchetypeGraph } from '../archetype/graph';
import { growRowPages } from '../archetype/rows';
import { createArchetypeSpace, releaseArchetypes, sharedSpace } from '../archetype/space';
import { assertsEnabled } from '../build-flags';
import { assertOutsideDefer, beginDefer, endDefer, runDeferred } from '../command/buffer';
import { applyDestroyEntity, createEntity, destroyEntity } from '../entity/entity';
import {
  assertEntityAlive,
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
import { createEmptyEntity, createEntityRest, createEntityWithOne } from '../entity/spawn';
import type { Entity, PageAllocator } from '../entity/types';
import type { Subscriber } from '../hook/types';
import { lookupAllIdentifiers, lookupIdentifier } from '../identifier/lookup';
import { lookupArgumentsScope, lookupScopedKey, lookupScopeStart } from '../identifier/scope';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { subscribeTransition } from '../machine/hooks';
import type { Machine, TransitionSubscriber } from '../machine/types';
import { dropQuerySubscriptions, subscribeEnter, subscribeExit } from '../query/hooks';
import { clearQueryResults } from '../query/membership';
import { createQueryStore } from '../query/store';
import { releaseRemnants } from '../entity/kept';
import { IsExcluded } from '../query/terms';
import type { Query, QueryParameter, QueryUnsubscriber } from '../query/types';
import { dropQueryEvents } from '../query/updates';
import { query, queryFirst } from '../query/view';
import { getRelationPairRecord, setRelationPairRecord } from '../relation/pairs';
import { releaseWorldTargetPages } from '../relation/target-pages';
import type { Relation, RelationPair } from '../relation/types';
import {
  notifyChangeSubscribers,
  subscribeAdd,
  subscribeChange,
  subscribeRemove,
  subscribeTraitRegistered,
} from '../trait/hooks';
import { addTrait, upsertTrait } from '../trait/add';
import { createAddBatch } from '../trait/add-batch';
import { getTraitTarget, getTraitTargets, hasTrait } from '../trait/has';
import { clearMaskPages, growMaskTables, releaseMaskSlots } from '../trait/mask-table';
import { releaseSharedRecords } from '../trait/shared-records';
import {
  assertSetTrait,
  getTrait,
  resolveSetTraitCallback,
  setTrait,
  setTraitChanged,
} from '../trait/record';
import { clearTraitInstances } from '../trait/registry';
import { removeTrait } from '../trait/remove';
import type { ConfigurableTrait, Trait, TraitHookInput } from '../trait/types';
import type { World, WorldContext } from './types';

let nextWorldId = 0;

/**
 * Creates a world whose entities carry methods, so entity.get(Position) works without the world
 * at hand. Worlds created here share one id space, which is how a method finds the world that
 * owns its entity. That table holds a world until it is destroyed.
 */
export function createWorld(): World {
  installEntityMethods();
  return createWorldWithAllocator(sharedAllocator);
}

/**
 * Creates a world that owns its allocator. Nothing outside the world refers to it, so dropping
 * the last reference frees it. Its entities carry no methods and only mean something to this
 * world. A program must not mix these with worlds from createWorld, since an entity method
 * cannot tell the two apart and reaches whichever shared world holds that id.
 */
export function createIsolatedWorld(): World {
  return createWorldWithAllocator(createPageAllocator([]));
}

/** The allocator decides where entity ids come from, shared between worlds or owned by this one. */
function createWorldWithAllocator(allocator: PageAllocator): World {
  const ctx = createWorldContext(allocator);
  const id = nextWorldId++;
  // Every world has the same properties in the same order, so all worlds share one hidden class.
  return Object.create(worldMethods, {
    [$internal]: { value: ctx },
    id: { value: id, enumerable: true },
    traits: { value: ctx.traits, enumerable: true },
    entities: { get: getEntities, enumerable: true },
  }) as World;
}

function createWorldContext(allocator: PageAllocator): WorldContext {
  const ctx = {
    entityIndex: null! as ReturnType<typeof createEntityIndex>,
    entityMasks: [],
    archetypes: createArchetypeGraph(
      allocator === sharedAllocator ? sharedSpace : createArchetypeSpace(),
      0
    ),
    pageLimit: 0,
    traitInstances: [],
    traitsByBit: [],
    observedRemovals: [],
    trackedTraits: [],
    traits: new Set<Trait>(),
    relations: [],
    queriesHashMap: new Map(),
    inlineQueries: { next: null, params: null, query: null, parent: null, key: null },
    queryInstances: [],
    walkBuffers: [],
    walkDepth: 0,
    actionInstances: [],
    notQueries: [],
    unlistedQueries: [],
    moveId: 0,
    destroyId: 0,
    moveFlips: [],
    dyingHeld: [],
    keeping: { count: 0, remnants: [], values: [], held: 0, words: undefined },
    stamped: [],
    remnantTraits: [],
    remnantReads: [],
    releaseRemnants,
    queryBatch: undefined,
    targetQuerySubscriptions: undefined,
    trackingRevision: 0,
    reads: 1,
    targetQueries: [],
    commands: [],
    commandCount: 0,
    unsettled: false,
    atRest: [],
    ref: null,
    destroyQueue: [],
    targetFlags: [],
    destroying: undefined,
    worldEntity: null,
    destroyed: false,
    entitySubscribedInstances: new Set(),
    deferDepth: 0,
    addBatch: createAddBatch(),
    settledCallbacks: undefined,
    settledQueue: [],
    settledCount: 0,
    settledRound: 0,
    createQueryStore,
    entitySpawnSubscriptions: new Set(),
    entityDestroySubscriptions: new Set(),
    traitRegisteredSubscriptions: new Set(),
  } as WorldContext;

  ctx.entityIndex = createEntityIndex(allocator, ctx, growPageTables);
  ctx.worldEntity = createEntityWithOne(ctx, IsExcluded);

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

function setOtherForm(
  ctx: WorldContext,
  first: Entity | Trait,
  second: any,
  value: any,
  flagChanged: boolean | undefined
) {
  if (typeof first !== 'number') return setWorldTrait(ctx, first, second);
  return setRelationPairRecord(ctx, first, second, value, flagChanged);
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
    if (spawnTraits.length === 0) return createEmptyEntity(ctx);
    if (spawnTraits.length === 1) return createEntityWithOne(ctx, spawnTraits[0]);
    return createEntityRest(ctx, ...spawnTraits);
  },

  defer<T>(fn: () => T): T {
    return runDeferred(this[$internal], fn);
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
          assertEntityAlive(ctx, target);
          const instance = ctx.traitInstances[(trait as Trait).id];
          if (instance === undefined) return false;
          const eid = getEntityId(target);
          return !!(instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag);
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
          const instance = ctx.traitInstances[(trait as Trait).id];
          if (instance === undefined) return false;
          const eid = getEntityId(target);
          return !!(instance.masks[eid >>> 10][(eid & 1023) << 2] & instance.bitflag);
        }
        return hasOtherForm(ctx, target, trait, 1);
      },

  add(first?: Entity | ConfigurableTrait, ...traits: ConfigurableTrait[]) {
    const ctx = this[$internal];
    if (typeof first === 'number') addTrait(ctx, first, traits);
    else addWorldTrait(ctx, first, traits);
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
      removeTrait(ctx, first, traits);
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
    /* @cold */ if (assertsEnabled) assertEntityAlive(ctx, first);
    const data = ctx.traitInstances[second.id];
    if (data === undefined) return undefined;
    const eid = getEntityId(first);
    if (!(data.masks[eid >>> 10][(eid & 1023) << 2] & data.bitflag)) return undefined;
    const traitCtx = second[$internal];
    return out === undefined ? traitCtx.get(eid, data.store) : traitCtx.getInto(eid, data.store, out);
  },

  set(first: Entity | Trait, second: any, value?: any, flagChanged?: boolean) {
    const ctx = this[$internal];
    if (typeof first !== 'number' || typeof second !== 'function') {
      return setOtherForm(ctx, first, second, value, flagChanged);
    }
    /* @cold */ if (assertsEnabled) assertSetTrait(ctx, first, second);
    const data = ctx.traitInstances[second.id]!;
    const eid = getEntityId(first);
    if (typeof value === 'function') {
      value = resolveSetTraitCallback(ctx, first, second, value, data, eid);
    }
    second[$internal].set(eid, data.store, value);
    data.version++;
    if (flagChanged !== false && (data.reconcileWrite !== undefined || data.changeHook.count)) {
      notifyChangeSubscribers(ctx, first, data);
    }
  },

  changed(first: Entity | Trait, trait?: Trait) {
    const ctx = this[$internal];
    if (typeof first === 'number') setTraitChanged(ctx, first, trait!);
    else setWorldTraitChanged(ctx, first);
  },

  targetFor(entity: Entity, relation: Relation<Trait> | Identifier) {
    return getTraitTarget(this[$internal], entity, relation);
  },

  targetsFor(entity: Entity, relation: Relation<Trait> | Identifier) {
    return getTraitTargets(this[$internal], entity, relation);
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
    clearWorld(ctx, false);
  },

  reset() {
    const ctx = this[$internal];
    assertNotDestroyed(ctx);
    assertOutsideDefer(ctx, 'world.reset');
    clearWorld(ctx, true);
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

  onTraitRegistered(callback: (trait: Trait) => void): QueryUnsubscriber {
    return subscribeTraitRegistered(this[$internal], callback);
  },
};

/** Each domain that keeps tables by page extends its own to the world's new page limit. */
function growPageTables(ctx: WorldContext, pageLimit: number) {
  growMaskTables(ctx, pageLimit);
  growRowPages(ctx.archetypes, pageLimit);
}

/**
 * Destroys every entity, then drops every trait instance, query and hook. Reset then starts over
 * with a new world entity, as a world that was just created.
 */
function clearWorld(ctx: WorldContext, recreate: boolean) {
  beginDefer(ctx);
  try {
    // Nothing is kept for Removed readers, which go with the rest.
    ctx.remnantTraits.length = 0;
    ctx.remnantReads.length = 0;
    ctx.atRest.length = 0;
    ctx.keeping.remnants.length = 0;
    getAliveEntities(ctx.entityIndex).forEach((entity) => {
      if (isEntityAlive(ctx.entityIndex, entity)) {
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

    // Clear shared pages before their ids can be leased by another world.
    releaseWorldTargetPages(ctx);
    if (ctx.entityIndex.allocator === sharedAllocator) {
      clearMaskPages(ctx.entityMasks, ctx.entityIndex.ownedPages);
      releaseSharedRecords(ctx.traitInstances, ctx.entityIndex.ownedPages);
      releaseArchetypes(ctx.archetypes, ctx.entityIndex.ownedPages);
      // Every shared world registers IsExcluded for its world entity.
      releaseMaskSlots(ctx.traits, IsExcluded[$internal].sharedMask.users === 1);
      // Reset leases its pages again and grows the new tables to match.
      if (recreate) ctx.pageLimit = 0;
    }
    ctx.entityMasks = [];
    ctx.traitsByBit = [];
    ctx.observedRemovals = [];
    ctx.trackedTraits = [];

    ctx.entityIndex.aliveCount = 0;
    releaseOwnedPages(ctx.entityIndex);
    ctx.entityIndex = createEntityIndex(
      recreate ? ctx.entityIndex.allocator : closedAllocator,
      ctx,
      growPageTables
    );

    for (const query of ctx.queriesHashMap.values()) {
      dropQuerySubscriptions(query);
      clearQueryResults(query);
      query.inlineNodes = null;
      if (query.cleanup === null) continue;
      for (let i = 0; i < query.cleanup.length; i++) query.cleanup[i]();
    }

    clearTraitInstances(ctx.traitInstances);
    ctx.stamped.length = 0;
    // A world with ids of its own starts over with a space of its own.
    ctx.archetypes = createArchetypeGraph(
      ctx.archetypes.space === sharedSpace ? sharedSpace : createArchetypeSpace(),
      ctx.pageLimit
    );
    // A destroyed world keeps no archetype id another world could use.
    if (!recreate) releaseArchetypes(ctx.archetypes, []);
    for (const trait of ctx.traits) {
      const worlds = trait[$internal].worlds;
      const at = worlds.indexOf(ctx.ref!);
      if (at !== -1) worlds.splice(at, 1);
    }
    ctx.traits.clear();
    ctx.relations.length = 0;

    ctx.queriesHashMap.clear();
    dropQueryEvents(ctx);
    ctx.inlineQueries = { next: null, params: null, query: null, parent: null, key: null };
    ctx.queryInstances.length = 0;
    ctx.walkBuffers = [];
    ctx.walkDepth = 0;
    ctx.actionInstances.length = 0;
    ctx.notQueries.length = 0;
    ctx.unlistedQueries.length = 0;
    ctx.targetQueries.length = 0;
    ctx.targetFlags.length = 0;

    // Every hook goes with what it was subscribed to, so the world is as a new one.
    ctx.entitySubscribedInstances.clear();
    ctx.entitySpawnSubscriptions.clear();
    ctx.entityDestroySubscriptions.clear();
    ctx.traitRegisteredSubscriptions.clear();

    // A destroyed world has no world entity, so it holds no page another world could use.
    ctx.worldEntity = recreate ? createEntityWithOne(ctx, IsExcluded) : null;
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
  setTrait(ctx, getWorldEntity(ctx), trait, value, true);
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
