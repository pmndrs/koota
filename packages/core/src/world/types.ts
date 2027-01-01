import type { ArchetypeGraph } from '../archetype/types';
import type { ActionInstance } from '../actions/actions';
import type { RestWork, WriteBatch } from '../command/types';
import type { createEntityIndex } from '../entity/entity-index';
import type { compileSpawner } from '../entity/spawner';
import type { Entity } from '../entity/types';
import type { Identifier, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { $entity, $instances, $internal } from '../internal';
import type { DefinitionMeta } from '../meta';
import type { Machine, MachineStates, TransitionSubscriber } from '../machine/types';
import type { holdsInTables } from '../query/archetypes';
import type { relocateQueries } from '../query/sources';
import type { createQueryStore } from '../query/store';
import type { runTargetQuery, runTargetQueryFirst } from '../query/view';
import type { settleWorld } from './settle';
import type {
  InlineQueryNode,
  Query,
  QueryInstance,
  QueryInputs,
  QuerySubscription,
  QueryParameter,
  QueryUnsubscriber,
  QueryView,
  ArchetypeHandle,
  TargetShape,
} from '../query/types';
import type { Relation, RelationPair } from '../relation/types';
import type { SystemScope, SystemWatcher } from '../system/types';
import type {
  ConfigurableTrait,
  ExtractSchema,
  SetTraitCallback,
  Trait,
  SubscribeTrait,
  TraitInit,
  TraitInstance,
  TraitOut,
  TraitRecord,
  TraitValue,
} from '../trait/types';
import type { SpawnPlans } from '../entity/spawn-plan';
import type { FlatStore } from '../storage/flat';
import type { ViewBinding } from '../view/types';

export type WorldContext = {
  /** Which sets of traits exist in this world and which one each entity holds. */
  archetypes: ArchetypeGraph;
  /** How new entities get what their spawns name, kept by the entity domain. */
  spawnPlans: SpawnPlans;
  /** The flat columns the world keeps for stores by entity id. See storage/flat. */
  flatStores: WeakMap<object, FlatStore>;
  entityIndex: ReturnType<typeof createEntityIndex>;
  /**
   * Tables used by this world, indexed by its trait instances' generation ids. Worlds with
   * entity methods can hold the same table at different indices.
   */
  entityMasks: Uint32Array[][];
  /** Pages of ids the world's tracker tables cover. */
  pageLimit: number;
  traitInstances: (TraitInstance | undefined)[];
  /** Trait instances by mask generation and bit index, so a mask word can be walked back to its traits. */
  traitsByBit: TraitInstance[][];
  /** What the loss of each trait owes and the listener revision it holds for. See trait/membership.ts. */
  removalWords: number[];
  removalWordsAt: number;
  traits: Set<Trait>;
  /** Registered relations in definition order. */
  relations: TraitInstance[];
  queriesHashMap: Map<string, QueryInstance>;
  /** Inline parameter lists already resolved, as a tree with one level per parameter. */
  inlineQueries: InlineQueryNode;
  queryInstances: (QueryInstance | undefined)[];
  /** The selections of lists, such as those ordered relations keep. A query keeps its own. */
  listBindings: ViewBinding[];
  actionInstances: (ActionInstance | undefined)[];
  /** The innermost system running on this world. */
  system: SystemScope | null;
  systemWatcher: SystemWatcher | null;
  /**
   * How many rounds of the app's schedule have ended, and the round each system of the schedule
   * last ran in, by the system's id. A system that has not changed rows here holds -1. A walk
   * that may write keeps its round on its binding.
   */
  round: number;
  systemRounds: number[];
  /** Tracking queries, and static queries that an entity holding no traits satisfies. */
  notQueries: QueryInstance[];
  /** The queries that keep no list. Each is told of every new archetype. */
  unlistedQueries: QueryInstance[];
  /** The handle of each table that was asked for, by archetype id. See query/tables.ts. */
  archetypeHandles: (ArchetypeHandle | undefined)[];
  /** Counts the moves of several traits and the destroys, so a query is told of each once. */
  moveId: number;
  destroyId: number;
  /** The bits a move of several traits flipped, by mask generation. */
  moveFlips: number[];
  /** What the entity being destroyed held when its destroy began, by mask generation. */
  dyingHeld: number[];
  /** The traits of that entity in the order of definition. Entries past its own are left over. */
  dyingTraits: TraitInstance[];
  /** Length of the ordered prefix in dyingTraits, or zero when the table alone suffices. */
  dyingCount: number;
  /** Machines, relations and identifiers finish their writes before any query exits. */
  dyingNeedsBatch: boolean;
  /** At least one relation on the dying entity cascades to its targets. */
  dyingOwnsTargets: boolean;
  /** Number of queries with subscriptions or dependent queries. A trait instance counts its own. */
  subscribedQueryCount: number;
  /** The only entity whose base queries can change, null for several, undefined outside a batch. */
  queryRoot: Entity | null | undefined;
  pendingQueries: QueryInputs[];
  /** Events waiting for delivery, a subscription and its entity in two slots each. */
  queryEvents: (QuerySubscription | Entity | undefined)[];
  queryEventCount: number;
  /**
   * Moves when a change subscriber or a Changed query is added. A binding found untracked at the
   * current value walks without change detection until it moves again.
   */
  trackingRevision: number;
  /**
   * Creating a tracking reader or scanning its candidates advances this count. Events record
   * the current count so each reader can tell what happened since its last scan.
   */
  reads: number;
  /** Queries indexed by target entity page and offset. */
  targetQueries: (QueryInstance[] | undefined)[][];
  /**
   * The targets the write in progress took from its entity and gave it, as flat entries of
   * relation, target and whether the entity held it before, and the target shapes still to be
   * told of them.
   */
  pairNotes: (TraitInstance | Entity | number)[];
  pendingShapes: TargetShape[];
  /** Flat entries of command, entity and two arguments. */
  commands: unknown[];
  /** Entries in use. The array keeps its store between flushes and is cleared in bulk. */
  commandCount: number;
  /** Keys reserved by commands in the log, as index, scope, key and entity. See identifier/reservation.ts. */
  reservedKeys: unknown[];
  reservedKeyCount: number;
  /** Parents the commands in the log give their entities, by the id of the scoping relation's trait. */
  pendingScopes: (Map<Entity, Entity> | undefined)[];
  /** Set when work is queued, so a scope end reads one field. */
  unsettled: boolean;
  /** A fragmentation review can move rows between commands, before the whole log settles. */
  pendingGraphReview: RestWork | undefined;
  /** Work waiting for the world to be at rest. Command runs it after the outermost scope. */
  atRest: RestWork[];
  /**
   * Work that moves rows on the engine's own account, waiting for the app's next structural
   * change, and the graph revision it was last asked for at.
   */
  atChange: RestWork[];
  changeMark: number;
  /** Pending entities in this world's current destruction cascade. */
  destroyQueue: Entity[];
  /**
   * Target, awaiting and subscribed bits paged by entity id. See relation/targets.ts,
   * relation/cascade.ts and query/hooks.ts.
   */
  targetFlags: (Uint8Array | undefined)[];
  /** The entity being destroyed cannot accept new scope children from an immediate spawn. */
  destroying: Entity | undefined;
  /** The entity that carries the world's own traits. Null once the world is destroyed. */
  worldEntity: Entity | null;
  destroyed: boolean;
  entitySubscribedInstances: Set<TraitInstance>;
  /** Open defer scopes. Structural changes join the command log while it is nonzero. See command/buffer.ts. */
  deferDepth: number;
  /** How many open scopes only queue commands and hold no rows themselves. */
  scopeDepth: number;
  /** What a write of several traits holds for its reconcile and notify phases. */
  writeBatch: WriteBatch;
  /**
   * The whenSettled callbacks waiting for the log to empty, in the order they were told. The
   * settle loop calls each with the world.
   */
  settledQueue: (((ctx: WorldContext) => void) | undefined)[];
  settledCount: number;
  /** Advances when a settle ends with callbacks still queued, so they no longer count as queued. */
  settledPass: number;
  /** Applies the log and runs the callbacks that wait for it. Scopes of every domain end here. */
  settle: typeof settleWorld;
  createQueryStore: typeof createQueryStore;
  /** Run a query the Vite plugin found that names a target known when it runs. */
  runTargetQuery: typeof runTargetQuery;
  runTargetQueryFirst: typeof runTargetQueryFirst;
  /** Compiles a spawn the Vite plugin found, for this world. */
  compileSpawner: typeof compileSpawner;
  /** Whether a query of the world that took whole tables names a trait. */
  holdsInTables: typeof holdsInTables;
  /** Has the world's queries follow a trait that changed storage. */
  relocateQueries: typeof relocateQueries;
  entitySpawnSubscriptions: Set<(entity: Entity) => void>;
  entityDestroySubscriptions: Set<(entity: Entity) => void>;
  traitRegisterSubscriptions: Set<(trait: Trait) => void>;
};

/** A trait event subscription. With an entity first it only fires for that entity. */
type SubscribeWorldTrait = SubscribeTrait & SubscribeTrait<[entity: Entity]>;

export type World = {
  /** @internal */
  [$entity]: Entity | null;
  /** @internal */
  readonly [$instances]: (TraitInstance | undefined)[];
  readonly meta?: DefinitionMeta;
  readonly id: number;
  readonly entities: Entity[];
  readonly traits: Set<Trait>;
  [$internal]: WorldContext;
  /** During deferral, reserve a handle for commands and relations. It becomes live when the spawn runs. */
  spawn(...traits: ConfigurableTrait[]): Entity;
  /** Resolve a root key or a path of keys from outer scope to local key. */
  lookup(pair: IdentifierPair, ...path: IdentifierPair[]): Entity | undefined;
  lookup(scope: Entity, first: IdentifierPair, ...path: IdentifierPair[]): Entity | undefined;
  /** Resolve the path prefix and return a snapshot of every owner of its final key. */
  lookupAll(pair: IdentifierPair, ...path: IdentifierPair[]): Entity[];
  lookupAll(scope: Entity, first: IdentifierPair, ...path: IdentifierPair[]): Entity[];
  /** With an entity alone, whether it is alive. With a trait alone, whether the world has it. */
  has(entity: Entity): boolean;
  has(entity: Entity, trait: Trait | RelationPair | Identifier | IdentifierPair): boolean;
  has(trait: Trait | Identifier | IdentifierPair): boolean;
  add(entity: Entity, ...traits: ConfigurableTrait[]): void;
  add(...traits: ConfigurableTrait[]): void;
  /** Set the value if the trait or pair is present, or add it with the value if it is not. */
  upsert<T extends Trait | RelationPair>(
    entity: Entity,
    trait: T,
    value: TraitInit<ExtractSchema<T>>
  ): void;
  upsert<T extends Trait>(trait: T, value: TraitInit<ExtractSchema<T>>): void;
  remove(entity: Entity, ...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]): void;
  remove(...traits: (Trait | Identifier | IdentifierPair)[]): void;
  get<T extends Trait | RelationPair>(
    entity: Entity,
    trait: T
  ): TraitRecord<ExtractSchema<T>> | undefined;
  /** Reads the entity's key. */
  get<K extends IdentifierKey>(entity: Entity, identifier: Identifier<K>): K | undefined;
  /** Fills out in place and returns it, without allocating. */
  get<T extends Trait | RelationPair, O extends TraitOut<T>>(
    entity: Entity,
    trait: T,
    out: O
  ): O | undefined;
  get<T extends Trait>(trait: T): TraitRecord<ExtractSchema<T>> | undefined;
  get<K extends IdentifierKey>(identifier: Identifier<K>): K | undefined;
  get<T extends Trait, O extends TraitOut<T>>(trait: T, out: O): O | undefined;
  set<T extends Trait | RelationPair>(
    entity: Entity,
    trait: T,
    value: TraitValue<ExtractSchema<T>> | SetTraitCallback<T>
  ): void;
  set<T extends Trait>(trait: T, value: TraitValue<ExtractSchema<T>> | SetTraitCallback<T>): void;
  /** Reports a change made in place, such as to an object a trait holds or a column. */
  markChanged(entity: Entity, trait: Trait): void;
  markChanged(trait: Trait): void;
  targetFor<T extends Trait>(entity: Entity, relation: Relation<T>): Entity | undefined;
  targetsFor<T extends Trait>(entity: Entity, relation: Relation<T>): Entity[];
  destroy(entity: Entity): void;
  destroy(): void;
  reset(): void;
  /**
   * Runs the function with structural changes deferred, as a walk does, and returns its result.
   * Spawns, adds, removals, destroys and machine transitions apply in call order when the
   * outermost scope ends. Use it around loops that change membership, such as a loop over
   * query.tables() that spawns or destroys.
   */
  defer<T>(fn: () => T): T;
  /**
   * Returns a callback for hooks that waits for structural changes to finish. Called inside a
   * walk, a hook or world.defer, it runs once when the outermost one has settled, however many
   * times it was called. Called at any other time, it runs at once. Ending a subscription does
   * not cancel a run that is waiting. Subscribe it to hooks of this world.
   */
  whenSettled(update: () => void): () => void;
  query<T extends QueryParameter[]>(key: Query<T>): QueryView<T>;
  query<T extends QueryParameter[]>(...parameters: T): QueryView<T>;
  queryFirst<T extends QueryParameter[]>(key: Query<T>): Entity | undefined;
  queryFirst<T extends QueryParameter[]>(...parameters: T): Entity | undefined;
  /** Observe future entries into a query. Existing matches are not replayed. */
  onEnter<T extends QueryParameter[]>(
    key: Query<T>,
    callback: (entity: Entity) => void
  ): QueryUnsubscriber;
  /** Observe future entries into a query. Existing matches are not replayed. */
  onEnter<T extends QueryParameter[]>(
    parameters: T,
    callback: (entity: Entity) => void
  ): QueryUnsubscriber;
  /** Observe entities leaving a query. */
  onExit<T extends QueryParameter[]>(
    key: Query<T>,
    callback: (entity: Entity) => void
  ): QueryUnsubscriber;
  /** Observe entities leaving a query. */
  onExit<T extends QueryParameter[]>(
    parameters: T,
    callback: (entity: Entity) => void
  ): QueryUnsubscriber;
  onAdd: SubscribeWorldTrait;
  onRemove: SubscribeWorldTrait;
  /** Reports future additions and writes. Removals use onRemove. */
  onChange: SubscribeWorldTrait;
  /** Reports transitions of one entity, or of every entity with the machine. */
  onTransition<S extends MachineStates>(
    entity: Entity,
    machine: Machine<S>,
    callback: TransitionSubscriber<S[keyof S]>
  ): QueryUnsubscriber;
  onTransition<S extends MachineStates>(
    machine: Machine<S>,
    callback: TransitionSubscriber<S[keyof S]>
  ): QueryUnsubscriber;
  onEntitySpawn(callback: (entity: Entity) => void): QueryUnsubscriber;
  onEntityDestroy(callback: (entity: Entity) => void): QueryUnsubscriber;
  onTraitRegister(callback: (trait: Trait) => void): QueryUnsubscriber;
};
