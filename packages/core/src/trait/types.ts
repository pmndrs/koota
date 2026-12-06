import type { RowMarks } from '../archetype/types';
import type { Entity } from '../entity/types';
import type { Hook } from '../hook/types';
import type { Identifier, IdentifierIndex, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { $internal } from '../internal';
import type { MachineContext, MachineInstance } from '../machine/types';
import type {
  GlobalModifier,
  QueryInstance,
  ReadModifier,
  ValuePredicate,
  WhereModifier,
} from '../query/types';
import type {
  ConfigurablePair,
  OrderedRelation,
  Relation,
  RelationPair,
  RelationSources,
} from '../relation/types';
import type {
  AoSFactory,
  CursorCompiler,
  MovedAccess,
  RequiredField,
  RowAccessors,
  Schema,
  Store,
  StoreType,
  TraitStorage,
  ColumnCarry,
} from '../storage/types';
import type { WorldContext } from '../world/types';
import type { SharedMaskSlot } from './mask-table';

// Backwards-compatible alias (the trait "type" is the storage layout).
export type TraitType = StoreType;

export type TraitValue<TSchema extends Schema> = TSchema extends AoSFactory
  ? ReturnType<TSchema>
  : Partial<TraitRecord<TSchema>>;

type IsAny<T> = 0 extends 1 & T ? true : false;

type RequiredKeys<TSchema extends Schema> = {
  [K in keyof TSchema]: TSchema[K] extends RequiredField ? K : never;
}[keyof TSchema];

/**
 * Whether add needs a value because the schema has a required field.
 * An unspecified schema may require input, so it cannot be added bare.
 */
export type RequiresInit<TSchema extends Schema> =
  IsAny<TSchema> extends true
    ? boolean
    : TSchema extends Record<string, never>
      ? false
      : TSchema extends RequiredField
        ? true
        : TSchema extends AoSFactory
          ? false
          : [RequiredKeys<TSchema>] extends [never]
            ? false
            : true;

/** The value a trait takes on add. Required fields must be present and the rest fall back to defaults. */
export type TraitInit<TSchema extends Schema> = TSchema extends AoSFactory
  ? ReturnType<TSchema>
  : RequiresInit<TSchema> extends true
    ? Partial<TraitRecord<TSchema>> & {
        [K in RequiredKeys<TSchema>]: TraitRecord<TSchema>[K & keyof TraitRecord<TSchema>];
      }
    : Partial<TraitRecord<TSchema>>;

type TraitInitArgs<TSchema extends Schema> =
  IsAny<TSchema> extends true
    ? any[]
    : RequiresInit<TSchema> extends true
      ? [params: TraitInit<TSchema>]
      : [params?: TraitInit<TSchema>];

/**
 * Accessors preserve the schema's paged store and maintain only trait-owned state.
 * The core owns membership, queries, revisions and events. Accessors must not re-enter it.
 */
export type TraitAccessors<S extends Schema = any> = {
  /**
   * Initialize while membership is absent. On failure, undo any partial writes or indexes.
   */
  add(this: void, ctx: WorldContext, index: number, store: Store<S>, value?: TraitValue<S>): void;
  /** Runs only for members. Commit the value and return whether this call changed it. */
  set(this: void, ctx: WorldContext, index: number, store: Store<S>, value: TraitValue<S>): boolean;
  /** Read without side effects. A table trait answers undefined for an entity that lacks it, any other runs only for members. SoA returns a snapshot with copied tuples and AoS returns the stored value. */
  get(this: void, ctx: WorldContext, index: number, store: Store<S>): TraitRecord<S>;
  /** Runs only for members. Read like get, but fill a caller-owned record and return it without allocating. */
  getInto(this: void, index: number, store: Store<S>, out: TraitRecord<S>): TraitRecord<S>;
  /** Release the references the value holds and any auxiliary state before membership is removed. Cleanup must not throw. */
  remove(this: void, index: number, store: Store<S>): void;
  /** Compiles cursor construction and iteration for SoA storage. */
  cursor: CursorCompiler | undefined;
};

/** Membership lifecycle. Ordered views use ordinary trait membership. */
export type TraitKind = 'trait' | 'machine' | 'relation' | 'identifier';

export type TraitContext<S extends Schema = any> = Readonly<TraitAccessors<S>> & {
  readonly id: number;
  readonly sharedMask: SharedMaskSlot;
  /**
   * For a trait stored by entity id, the one store every world that shares entity ids uses.
   * Undefined until such a world registers the trait, and for a table trait.
   */
  readonly sharedStore: Store<S> | undefined;
  readonly createStore: () => Store<S>;
  /** Drops the references stored by entity id for a trait an entity no longer holds. */
  readonly clear: ((index: number, store: any) => void) | undefined;
  readonly type: StoreType;
  /** True when the schema has a required field, so add needs a value. */
  readonly required: RequiresInit<S>;
  /** It decides the accessor set together with the type. */
  readonly storage: TraitStorage;
  /** Whether setStorage declared the storage, which is then final. Otherwise the world decides. */
  readonly pinned: boolean;
  /**
   * The whole add and the whole remove of the trait for an entity, written for the storage the
   * trait is in. An entity method calls them with nothing decided before, so the code that runs
   * for a trait stored by entity id is never the code that ran for a table trait. Undefined for a
   * trait that brings accessors of its own.
   */
  readonly attach: ((entity: Entity, config: ConfigurableTrait) => void) | undefined;
  readonly detach: ((entity: Entity, trait: Trait) => void) | undefined;
  /** Stands for the trait's current storage. What is compiled for that storage is kept under it. */
  readonly storageKey: object;
  /** Where the trait's first reader and writer by entity id go once it has left the tables. */
  readonly moved: MovedAccess | undefined;
  /**
   * The worlds that have registered the trait, which a change of storage has to reach. Held
   * weakly, since a world with ids of its own is collected once it is dropped.
   */
  readonly worlds: WeakRef<WorldContext>[];
  /** What fills and empties a row of a trait stored in tables, compiled from its schema. */
  readonly rowAccessors: RowAccessors | undefined;
  /**
   * Whether a value that is absent or an object can be stored as it is, by the trait's schema.
   * Then storing it runs no user code and cannot fail, so a new entity can be given the trait
   * with nothing prepared first.
   */
  readonly direct: boolean;
  registered: boolean;
  /** How many worlds hold an instance of the trait. */
  instanceCount: number;
  /** Shared inline value filters, keyed by predicate identity. */
  valueModifiers: WeakMap<ValuePredicate, WhereModifier> | undefined;
  /** The one Global term for this trait, created on first use. */
  globalModifier: GlobalModifier | undefined;
  /** The Read of this trait alone and the Read of its Global alone, created on first use. */
  readModifier: ReadModifier | undefined;
  globalReadModifier: ReadModifier | undefined;
  /** The trait's compiled reads and writes by entity, created on first use. */
  access: TraitAccess | undefined;
  /** Where access last found the trait's storage. */
  accessCache: AccessCache | undefined;
  /** Builds a record of the schema defaults, compiled on first use. See record. */
  createRecord: (() => unknown) | undefined;
  /** Initialize domain-specific state after the instance is installed and before observers run. */
  onRegister?: (ctx: WorldContext, instance: TraitInstance) => void;
  machine: MachineContext | undefined;
  relation: Relation<any> | null;
  /** Given at creation. A state machine claims its states afterwards, which keep their accessors. */
  kind: TraitKind;
  /** The trait tracks identifier presence. Keys live in the world-local identifier index. */
  identifier: Identifier | undefined;
  /** The trait that holds what an entity lost of this one. Made the first time it is needed. */
  remnant: Trait | undefined;
  /** For a remnant, the trait whose lost values it holds. */
  remnantOf: Trait | undefined;
};

export type Trait<TSchema extends Schema = any> = {
  /** Public read-only ID for fast array lookups */
  readonly id: number;
  /** Defaults for new members. Field names, storage kinds, and tuple lengths are fixed. */
  readonly schema: TSchema;
  /** Where the trait's records live. A plain trait starts in the tables unless declared otherwise. */
  readonly storage: TraitStorage;
  /**
   * Sets where the trait's records live and returns the trait. In a table a record sits in the
   * entity's row, packed with those of the entities that hold the same traits. With sparse
   * storage it is kept by entity id and adding or removing the trait moves nothing. Call it
   * before a world uses the trait. It throws after that.
   */
  setStorage<T>(this: T, storage: TraitStorage): T;
  /**
   * Create a record of the schema defaults, such as a scratch record for get to fill.
   * A required value has no default, so it has no record.
   */
  readonly record: TSchema extends RequiredField ? never : () => TraitRecordFromSchema<TSchema>;
  readonly [$internal]: TraitContext<TSchema>;
} & ((...params: TraitInitArgs<TSchema>) => [Trait<TSchema>, TraitInit<TSchema>]);

export type TagTrait = Trait<Record<string, never>> & { [$internal]: { type: 'tag' } };

export type TraitTuple<T extends Trait = Trait> = [
  T,
  T extends Trait<infer S extends Schema> ? TraitInit<S> : never,
];

/** A trait with a required field cannot be added bare. It is called with its value instead. */
export type ConfigurableTrait<T extends Trait = Trait> =
  | (T & { readonly [$internal]: { readonly required: false } })
  | TraitTuple<T>
  | ConfigurablePair<T>
  | IdentifierPair;

export type SetTraitCallback<T extends Trait | RelationPair> = (
  prev: TraitRecord<ExtractSchema<T>>
) => TraitValue<ExtractSchema<T>>;

/** Reads, writes and checks one trait of any entity in a world. See access. */
export type TraitAccess<T extends Trait = Trait> = {
  /** Schema traits return a snapshot and factory traits return the stored value. */
  read(world: World, entity: Entity): TraitRecord<T>;
  /** Fills a schema record the caller owns and returns it, so the read allocates nothing. */
  readInto<O extends TraitOut<T>>(world: World, entity: Entity, out: O): O;
  /** Writes the value and reports the change, as set does. */
  write(world: World, entity: Entity, value: TraitValue<ExtractSchema<T>>): void;
  /** Whether the entity holds the trait. A read or write takes this as given. */
  has(world: World, entity: Entity): boolean;
};

// A tag has no data, so it has no record.
type TraitRecordFromSchema<T extends Schema> = T extends AoSFactory
  ? ReturnType<T>
  : T extends Record<string, never>
    ? undefined
    : {
        [P in keyof T]: T[P] extends (...args: never[]) => unknown ? ReturnType<T[P]> : T[P];
      };

/**
 * The record of a trait.
 * For SoA it is a snapshot of the state for a single entity.
 * For AoS it is the state instance for a single entity.
 */
export type TraitRecord<T extends Trait | Schema> = T extends Trait
  ? TraitRecordFromSchema<T['schema']>
  : TraitRecordFromSchema<T>;

/**
 * A caller-owned record that get fills in place, such as one returned by an earlier get.
 * AoS traits return their stored value, so they take none.
 */
export type TraitOut<T extends Trait | RelationPair> =
  ExtractSchema<T> extends AoSFactory ? never : TraitRecord<ExtractSchema<T>>;

// Type Utils
export type ExtractSchema<T extends Trait | Relation<Trait> | RelationPair> =
  T extends RelationPair<infer R>
    ? ExtractSchema<R>
    : T extends Relation<infer R>
      ? ExtractSchema<R>
      : T extends Trait<infer S extends Schema>
        ? S
        : never;
export type ExtractStore<T extends Trait> = T extends {
  [$internal]: { createStore(): infer Store };
}
  ? Store
  : never;
export type ExtractIsTag<T extends Trait> = T extends { [$internal]: { type: 'tag' } } ? true : false;

export type IsTag<T extends Trait> = ExtractIsTag<T>;

export interface TraitInstance<T extends Trait = Trait, S extends Schema = ExtractSchema<T>> {
  /** Revision for possible writes and membership changes, even without change events. */
  version: number;
  /**
   * How often a living entity has lost the trait while it was stored in tables, and the count at
   * which its storage is next reviewed. A steady trait is never removed, so it is never reviewed.
   */
  removes: number;
  reviewAt: number;
  /** The stamps of a trait some tracking query names, or null while none does. */
  stamps: Stamps | null;
  generationId: number;
  /** Its edge in the archetype graph. */
  edge: number;
  /**
   * Whether the trait is stored in tables, where holding it decides an entity's archetype. This
   * is where code that has a world asks. It follows the definition's storage, which is what code
   * that compiles for a trait before any world asks.
   */
  splits: boolean;
  /**
   * For a table trait, whether each archetype holds it, by archetype id. An archetype keeps its
   * traits for good, so an entry never changes. An entity holds the trait when the archetype of
   * its row does.
   */
  inArchetype: boolean[];
  /** The mask table of this generation, held here so a membership read skips ctx.entityMasks. */
  masks: Uint32Array[];
  /**
   * For a trait stored by entity id, advances when an entity gains or loses it. A query that
   * tests the trait reads it to tell whether its entities may have changed.
   */
  membership: number;
  /**
   * For a trait stored by entity id that a walk of rows tests, where its holders are marked row
   * by row. Null for a trait no such walk tests.
   */
  marks: RowMarks | null;
  bitflag: number;
  trait: T;
  store: Store<S>;
  /** Queries with subscriptions or dependents that read this trait or its pairs. */
  subscribedQueryCount: number;
  /**
   * The static queries told when an entity gains or loses the trait: those that keep a list and
   * those a subscriber watches.
   */
  queries: QueryInstance[];
  /**
   * How many of them keep entities of their own, in a list or in the list of a query that
   * follows them. Any other is read from where the traits are stored and is never out of date.
   */
  keptQueryCount: number;
  /** Tracking queries (Added/Removed/Changed) that include this trait */
  trackingQueries: QueryInstance[];
  /** The tracking queries with listeners that read this trait's changes. A write reaches them. */
  changeWatchers: QueryInstance[];
  /** The queries that test this trait's value. A write has each of them test the entity again. */
  valueQueries: QueryInstance[] | null;
  /**
   * While a Removed reader names the trait, the remnant an entity that loses it gains in its place,
   * which holds the value it lost. Null otherwise.
   */
  remnant: TraitInstance | null;
  /** For a remnant, the entities that gained it and have not let it go, oldest first. */
  remnantLog: RemnantLog | null;
  /** Queries that filter by this relation (only for relation traits) */
  relationQueries: QueryInstance[];
  /** Required identifier keys narrow the static queries that read this relation. */
  relationQueryIdentifiers: Identifier[] | undefined;
  /** Relations whose targets lead to the anchored queries that read this trait. */
  anchorRelations: TraitInstance[];
  schema: S;
  changeHook: Hook;
  addHook: Hook;
  removeHook: Hook;
  /** Hooks of the relation filters subscribed on this relation, by pair. */
  relationFilterHooks: Map<RelationPair, RelationFilterHooks> | null;
  /**
   * Paged relation targets.
   * For exclusive: relationTargets[pageId][offset] = targetId (number)
   * For non-exclusive: relationTargets[pageId][offset] = [targetId1, targetId2, ...] (number[])
   */
  relationTargets?: any[][];
  /**
   * Where the entity sits in the sources of each target, laid out like relationTargets. Only an
   * indexed relation has it, see addToRelationSources.
   * For exclusive: relationSlots[pageId][offset] = position (number)
   * For non-exclusive: relationSlots[pageId][offset] = [position1, position2, ...] (number[])
   */
  relationSlots?: any[][];
  identifier: IdentifierIndex | undefined;
  machine: MachineInstance | undefined;
  relationSourcesByTarget?: RelationSources[];
  /** Ordered projections of the sources of each target. */
  orderedTraits: TraitInstance<OrderedRelation>[] | undefined;
}

/** A type whose presence can be queried or observed through a trait. */
export type TraitInput = Trait | Relation<Trait> | Identifier;

/** Resolve a type to its backing trait. Identifiers carry no trait data. */
type ExtractTrait<T> = T extends Identifier
  ? TagTrait
  : T extends Relation<infer TTrait>
    ? TTrait
    : T;

/** Maps modifier inputs to the traits they read. A relation gives its trait and a pair gives none. */
export type ExtractModifierTraits<T extends unknown[]> = T extends [infer First, ...infer Rest]
  ? First extends RelationPair
    ? ExtractModifierTraits<Rest>
    : [ExtractTrait<First>, ...ExtractModifierTraits<Rest>]
  : T extends []
    ? []
    : ExtractTrait<Exclude<T[number], RelationPair>>[];

export type RelationFilterHooks = {
  added: Hook;
  removed: Hook;
  stop: () => void;
};

export type TraitHookInput =
  Trait | Relation<Trait> | RelationPair<Trait> | Identifier | IdentifierPair;

/**
 * The call shape of onAdd, onRemove and onChange. The leading parameters scope it, so the world form takes an
 * optional entity first while an entity method takes none.
 */
export type SubscribeTrait<P extends unknown[] = []> = {
  <K extends IdentifierKey>(
    ...args: [
      ...P,
      input: Identifier<K> | IdentifierPair<K>,
      callback: (entity: Entity, key: K) => void,
    ]
  ): () => void;
  <T extends Trait>(...args: [...P, trait: T, callback: (entity: Entity) => void]): () => void;
  <T extends Trait>(
    ...args: [...P, relation: Relation<T>, callback: (entity: Entity, target: Entity) => void]
  ): () => void;
  <T extends Trait>(
    ...args: [...P, pair: RelationPair<T>, callback: (entity: Entity, target: Entity) => void]
  ): () => void;
  (
    ...args: [
      ...P,
      input: Trait | Relation<Trait> | RelationPair,
      callback: (entity: Entity, target?: Entity) => void,
    ]
  ): () => void;
};

export type TraitInstanceArray = (TraitInstance | undefined)[];

/**
 * The entities that gained a remnant and still hold it, in order, each with the read count it
 * gained it at. An entry is let go once the Removed readers of the remnant are done with it.
 */
export type RemnantLog = {
  /** The trait whose lost values the remnant holds. */
  source: TraitInstance;
  entities: Entity[];
  stamps: number[];
  /** A record of the trait's fields that its lost value is read into, for a schema trait. */
  scratch: Record<string, unknown> | undefined;
  /**
   * For a table trait, the copy of its value from the row an entity leaves into the remnant's
   * column of the row it takes, compiled for the store it was made for. Remade if the trait's
   * store changes.
   */
  carries: ColumnCarry[];
  carried: unknown;
  carriedTo: unknown;
  /**
   * How many of the first entries wait on one reader, the one that ran longest ago, as of the
   * progress of that reader beside it. A pass steps over them until that reader runs again.
   */
  pinned: number;
  pinner: QueryInstance | null;
  pinnedAt: number;
};

/**
 * For each entity, by entity page, the world's read count when it last gained a trait or a pair,
 * when that was last gained or written, and when the entity last lost it. Zero means never.
 */
export type Stamps = {
  added: Float64Array[];
  changed: Float64Array[];
  lost: Float64Array[];
};

/** Work held for later. It takes the world and the entity ahead of its own inputs. */
export type HeldCall = (
  ctx: WorldContext,
  entity: Entity,
  a: any,
  b: any,
  c: any,
  d: any,
  e: any
) => void;

/**
 * What a multi-trait add owes once every trait is in place. The adds of a world share these as
 * stacks. An add publishes what it pushed and pops it, so a spawn made inside a hook nests above
 * the add that is still publishing.
 */
export type AddBatch = {
  /**
   * The traits gained: the plain ones, and the trait a pair or an identifier brought with it.
   * They settle together, so a query that reads several of them hears of the add once.
   */
  gained: TraitInstance[];
  gainedCount: number;
  /**
   * The traits a machine gave and took. The machine settles its own queries that keep a list.
   * Those that keep none hear of these with the traits gained.
   */
  flipped: TraitInstance[];
  flippedCount: number;
  /** The query updates of pairs, identifiers and machines, six slots each. A call, then its inputs. */
  updates: unknown[];
  updateCount: number;
  /** Hooks in argument order, six slots each. An added trait with its target, or a call. */
  hooks: unknown[];
  hookCount: number;
  /**
   * The list an add gathers its plain traits in, and the list of the values given for them. An
   * add borrows both and hands them back, so they are made once. While they are out, an add that
   * starts inside that one makes its own.
   */
  traits: TraitInstance[] | undefined;
  values: unknown[] | undefined;
};
