import type { SavedWorld, SaveOptions } from '../save/types';
import type { ArchetypeGraph } from '../archetype/types';
import type { ActionInstance } from '../actions/actions';
import type { RestWork, SettledCallback, WriteBatch } from '../command/types';
import type { createEntityIndex } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import type { Identifier, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { $internal } from '../internal';
import type { DefinitionMeta } from '../meta';
import type { Machine, MachineStates, TransitionSubscriber } from '../machine/types';
import type { holdsInTables } from '../query/archetypes';
import type { relocateQueries } from '../query/sources';
import type { createQueryStore } from '../query/store';
import type {
  InlineQueryNode,
  Query,
  QueryInstance,
  QueryInputs,
  QuerySubscription,
  QueryParameter,
  QueryUnsubscriber,
  QueryView,
  Table,
} from '../query/types';
import type { Relation, RelationPair } from '../relation/types';
import type { SystemScope } from '../system/types';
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
import type { IterationBuffers } from '../view/types';

export type WorldContext = {
  /** Which sets of traits exist in this world and which one each entity holds. */
  archetypes: ArchetypeGraph;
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
  walkBuffers: IterationBuffers[];
  walkDepth: number;
  actionInstances: (ActionInstance | undefined)[];
  /** The innermost system running on this world. */
  system: SystemScope | null;
  /**
   * How many rounds of the app's schedule have ended, and the round each system last changed rows
   * in, by the system's id. A round ends when a system that changed rows in it does so again.
   */
  round: number;
  systemRounds: number[];
  /** Tracking queries, and static queries that an entity holding no traits satisfies. */
  notQueries: QueryInstance[];
  /** The queries that keep no list. Each is told of every new archetype. */
  unlistedQueries: QueryInstance[];
  /** The handle of each table that was asked for, by archetype id. See query/tables.ts. */
  tableHandles: (Table | undefined)[];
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
   * How many times a tracking query has run or been created. A stamped trait records this count
   * at each event, so a reader can tell what happened since it last looked.
   */
  reads: number;
  /** Queries indexed by target entity page and offset. */
  targetQueries: (QueryInstance[] | undefined)[][];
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
  /** Target and awaiting bits paged by entity id. See relation/targets.ts and relation/cascade.ts. */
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
  settledCallbacks: WeakMap<() => void, SettledCallback> | undefined;
  settledQueue: (SettledCallback | undefined)[];
  settledCount: number;
  settledRound: number;
  createQueryStore: typeof createQueryStore;
  /** Whether a query of the world that took whole tables names a trait. */
  holdsInTables: typeof holdsInTables;
  /** Has the world's queries follow a trait that changed storage. */
  relocateQueries: typeof relocateQueries;
  entitySpawnSubscriptions: Set<(entity: Entity) => void>;
  entityDestroySubscriptions: Set<(entity: Entity) => void>;
  traitRegisteredSubscriptions: Set<(trait: Trait) => void>;
  loadSubscriptions: Set<() => void>;
};

/** A trait event subscription. With an entity first it only fires for that entity. */
type SubscribeWorldTrait = SubscribeTrait & SubscribeTrait<[entity: Entity]>;

export type World = {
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
  /** Fills out in place and returns it, without allocating. */
  get<T extends Trait | RelationPair, O extends TraitOut<T>>(
    entity: Entity,
    trait: T,
    out: O
  ): O | undefined;
  get<T extends Trait>(trait: T): TraitRecord<ExtractSchema<T>> | undefined;
  get<T extends Trait, O extends TraitOut<T>>(trait: T, out: O): O | undefined;
  set<T extends Trait | RelationPair>(
    entity: Entity,
    trait: T,
    value: TraitValue<ExtractSchema<T>> | SetTraitCallback<T>,
    flagChanged?: boolean
  ): void;
  set<T extends Trait>(trait: T, value: TraitValue<ExtractSchema<T>> | SetTraitCallback<T>): void;
  changed(entity: Entity, trait: Trait): void;
  changed(trait: Trait): void;
  targetFor<K extends IdentifierKey>(entity: Entity, identifier: Identifier<K>): K | undefined;
  targetFor<T extends Trait>(entity: Entity, relation: Relation<T>): Entity | undefined;
  targetsFor<K extends IdentifierKey>(entity: Entity, identifier: Identifier<K>): K[];
  targetsFor<T extends Trait>(entity: Entity, relation: Relation<T>): Entity[];
  destroy(entity: Entity): void;
  destroy(): void;
  reset(): void;
  /**
   * Saves what the world holds, to be loaded in the same process. The options name the traits to
   * leave out, or the only ones to save. Rows come back exactly where a trait left out is stored
   * by entity id, and follow who holds it where it is in the tables.
   */
  save(options?: SaveOptions): SavedWorld;
  /**
   * Loads a save in place of what the world holds. Listeners stay attached and hear nothing of
   * it. A trait the save left out stays on every entity that holds it and is alive after.
   */
  load(saved: SavedWorld): void;
  /**
   * Runs the function with structural changes deferred, as a walk does, and returns its result.
   * Spawns, adds, removals, destroys and machine transitions apply in call order when the
   * outermost scope ends. Use it around loops that change membership, such as a loop over
   * query.tables() that spawns or destroys.
   */
  defer<T>(fn: () => T): T;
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
  onTraitRegistered(callback: (trait: Trait) => void): QueryUnsubscriber;
  /**
   * Reports each load once the world holds what was saved. A load tells no other listener what it
   * changed, so whatever follows the world by its events is built again here.
   */
  onLoad(callback: () => void): QueryUnsubscriber;
};
