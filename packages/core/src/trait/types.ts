import type { RowMarks } from '../archetype/types';
import type { Entity } from '../entity/types';
import type { Hook } from '../hook/types';
import type { Identifier, IdentifierIndex, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { $internal } from '../internal';
import type { DefinitionMeta } from '../meta';
import type { MachineContext, MachineInstance } from '../machine/types';
import type {
  GlobalModifier,
  QueryInstance,
  ReadModifier,
  TargetShape,
  ValuePredicate,
  WhereModifier,
} from '../query/types';
import type {
  ConfigurablePair,
  OrderedRelation,
  Relation,
  RelationPair,
  RelationSourcePages,
  RelationTargetPages,
} from '../relation/types';
import type {
  AoSFactory,
  CursorCompiler,
  FieldValue,
  ReadonlySchemaCursor,
  RequiredField,
  RowAccessors,
  TableAccessors,
  Schema,
  SchemaCursor,
  Store,
  StoreType,
  TraitStorage,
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
  /** Runs only for members. Commit the value. */
  set(this: void, ctx: WorldContext, index: number, store: Store<S>, value: TraitValue<S>): void;
  /** Read without side effects. A table trait answers undefined for an entity that lacks it, any other runs only for members. SoA returns a snapshot with copied tuples and AoS returns the stored value. */
  get(this: void, ctx: WorldContext, index: number, store: Store<S>): TraitRecord<S>;
  /** Runs only for members. Read like get, but fill a caller-owned record and return it without allocating. */
  getInto(
    this: void,
    ctx: WorldContext,
    index: number,
    store: Store<S>,
    out: TraitRecord<S>
  ): TraitRecord<S>;
  /**
   * Release the references a value stored by entity id holds, as the trait is removed. A table row
   * is cleared when it is vacated, so a table trait has nothing to release here. Must not throw.
   */
  remove(this: void, index: number, store: Store<S>): void;
  /** Compiles cursor construction and iteration for SoA storage. */
  cursor: CursorCompiler | undefined;
};

/** Membership lifecycle. Ordered views use ordinary trait membership. */
export type TraitKind = 'trait' | 'machine' | 'relation' | 'identifier';

export type TraitContext<S extends Schema = any> = Readonly<TraitAccessors<S>> & {
  readonly id: number;
  /** For a replaceable schema, the definition whose accessors are currently in use. */
  readonly schemaId?: number;
  /** Snapshot subscribers can read a migrated record without a gameplay change event. */
  readonly schemaListeners?: Set<() => void>;
  readonly sharedMask: SharedMaskSlot;
  /**
   * For a trait stored by entity id, the one store every world that shares entity ids uses.
   * Undefined until such a world registers the trait, and for a table trait.
   */
  readonly sharedStore: Store<S> | undefined;
  /** The columns every world that shares entity ids uses while it keeps the trait in tables. */
  readonly tableStore: Store<S> | undefined;
  readonly createStore: () => Store<S>;
  readonly type: StoreType;
  /** True when the schema has a required field, so add needs a value. */
  readonly required: RequiresInit<S>;
  /** It decides the accessor set together with the type. */
  readonly storage: TraitStorage;
  /** The storage is declared, which is final. Any other is chosen by the trait domain. */
  readonly pinned: boolean;
  /** The accessors compiled for each storage, made when first needed and shared by every world. */
  readonly compiled: { table: TableAccessors | undefined; sparse: TraitAccessors<S> | undefined };
  /** Stands for the trait's current storage. What is compiled for that storage is kept under it. */
  readonly storageKey: object;
  /** The automatic storage review of the trait, made once. */
  readonly review: ((ctx: WorldContext) => void) | undefined;
  /** What fills and empties a row of a trait stored in tables, compiled from its schema. */
  readonly rowAccessors: RowAccessors | undefined;
  /** A plain trait with constant defaults can initialize a row without running user code. */
  readonly direct: boolean;
  registered: boolean;
  /** Shared inline value filters, keyed by predicate identity. */
  valueModifiers: WeakMap<ValuePredicate, WhereModifier> | undefined;
  /** The one Global term for this trait, created on first use. */
  globalModifier: GlobalModifier | undefined;
  /** The Read of this trait alone, created on first use. */
  readModifier: ReadModifier | undefined;
  /** Builds a record of the schema defaults, compiled on first use. See record. */
  createRecord: (() => unknown) | undefined;
  /** Initialize domain-specific state after the instance is installed and before observers run. */
  onRegister?: (ctx: WorldContext, instance: TraitInstance) => void;
  /**
   * For a relation, identifier or machine, whether nobody follows it by its pairs, keys or
   * transitions and no other entity goes with the one that holds it. The listeners any trait can
   * have are not part of the answer. Whoever changes it advances listeners.revision.
   */
  isQuiet?: (instance: TraitInstance) => boolean;
  /** Releases what the domain keeps for an entity that loses the trait with nobody to tell. */
  release?: (entity: Entity, instance: TraitInstance) => void;
  machine: MachineContext | undefined;
  relation: Relation<any> | null;
  /** Given at creation. A state machine claims its states afterwards, which keep their accessors. */
  kind: TraitKind;
  /** The trait tracks identifier presence. Keys live in the world-local identifier index. */
  identifier: Identifier | undefined;
  /** The tag that says an entity lost this trait, made when a Removed first names it. */
  loss: Trait | undefined;
  /** For such a tag, the trait it stands for. */
  lossOf: Trait | undefined;
};

export type Trait<TSchema extends Schema = any> = {
  readonly meta?: DefinitionMeta;
  /** Public read-only ID for fast array lookups */
  readonly id: number;
  /** Defaults for new members. Field names, storage kinds, and tuple lengths are fixed. */
  readonly schema: TSchema;
  /**
   * The storage declared with setStorage, or 'table' when none is. Each world chooses where it
   * stores a trait that declares none.
   */
  readonly storage: TraitStorage;
  /**
   * Sets where the trait's records live and returns the trait. In a table a record sits in the
   * entity's row, packed with those of the entities that hold the same traits. With sparse
   * storage it is kept by entity id and adding or removing the trait moves nothing. Call it
   * before a world uses the trait. It throws after that.
   */
  setStorage<T>(this: T, storage: TraitStorage): T;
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

// A tag has no data, so it has no record.
type TraitRecordFromSchema<T extends Schema> = T extends AoSFactory
  ? ReturnType<T>
  : T extends Record<string, never>
    ? undefined
    : { [P in keyof T]: FieldValue<T[P]> };

/**
 * The record of a trait.
 * For SoA it is a snapshot of the state for a single entity.
 * For AoS it is the state instance for a single entity.
 */
export type TraitRecord<T extends Trait | Schema> = T extends Trait
  ? TraitRecordFromSchema<T['schema']>
  : TraitRecordFromSchema<T>;

/**
 * What a walk or a view's get hands out for a trait: a cursor on the entity's row for a schema
 * trait and the stored value for a trait stored whole. A cursor is borrowed. It reads and writes
 * the world directly and moves on to the next row or lookup.
 */
export type Cursor<T extends Trait | Schema> = T extends Trait
  ? SchemaCursor<T['schema']>
  : SchemaCursor<T>;

/** A cursor for a trait that is only read. */
export type ReadonlyCursor<T extends Trait | Schema> = T extends Trait
  ? ReadonlySchemaCursor<T['schema']>
  : ReadonlySchemaCursor<T>;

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
   * The record the world holds of the trait for itself, where it holds one by reference, and the
   * version it was read at. It stands while the version does.
   */
  own: unknown;
  ownAt: number;
  /**
   * How often a living entity has lost the trait while it was stored in tables, the count at
   * which its storage is next looked at, and the most entities that held it as its removals were
   * counted. A steady trait is never removed, so it is never reviewed. The count and the holders
   * halve as rounds of the app's schedule pass, from the window of 64 rounds they were last
   * brought up to date in. A command that removes from many entities notes the count it started
   * from.
   */
  removes: number;
  reviewAt: number;
  held: number;
  removesWindow: number;
  removesMark: number;
  /** When each holder last gained the trait. Kept while an Added query reads it. */
  addedStamps: Stamps | null;
  /** When each holder last gained or wrote the trait. Kept while a Changed query reads it. */
  changedStamps: Stamps | null;
  /** The trait's loss tag in this world, once a Removed query has read it. */
  loss: TraitInstance | undefined;
  generationId: number;
  /** Its edge in the archetype graph. */
  edge: number;
  /** Whether the trait has no subscriber, listed query, anchor relation, or tracking query. */
  quiet: boolean;
  /** Whether a write has a reader: a Changed query, a value filter or a change subscriber. */
  watched: boolean;
  /** Whether a view sorts by the trait, so a destroyed holder has to advance its version. */
  sorted: boolean;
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
  /** Accessors and storage decisions belong to the space that owns these rows. */
  context: TraitContext;
  /** The context's set, kept here so a write finds it in one load from the instance. */
  set: TraitContext['set'];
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
  /** Tracking queries (Added/Changed) that include this trait */
  trackingQueries: QueryInstance[];
  /** The tracking queries with listeners that read this trait's changes. A write reaches them. */
  changeWatchers: QueryInstance[];
  /** The queries that test this trait's value. A write has each of them test the entity again. */
  valueQueries: QueryInstance[] | null;
  /** Queries that filter by this relation (only for relation traits) */
  relationQueries: QueryInstance[];
  /** Required identifier keys narrow the static queries that read this relation. */
  relationQueryIdentifiers: Identifier[] | undefined;
  /** Relations whose targets lead to the anchored queries that read this trait. */
  anchorRelations: TraitInstance[];
  /** The target shapes of this relation that have a subscriber, which hear of each pair write. */
  subscribedShapes: TargetShape[];
  schema: S;
  changeHook: Hook;
  addHook: Hook;
  removeHook: Hook;
  /** Hooks of the relation filters subscribed on this relation, by pair. */
  relationFilterHooks: Map<RelationPair, RelationFilterHooks> | null;
  /**
   * Paged relation targets.
   * For exclusive: Int32Array pages holding target handles or NO_TARGET.
   * For non-exclusive: relationTargets[pageId][offset] = [targetId1, targetId2, ...] (number[]).
   */
  relationTargets?: RelationTargetPages;
  /**
   * Where the entity sits in the sources of each target, laid out like relationTargets. Only an
   * indexed relation has it, see addToRelationSources.
   * For exclusive: relationSlots[pageId][offset] = position (number)
   * For non-exclusive: relationSlots[pageId][offset] = [position1, position2, ...] (number[])
   */
  relationSlots?: ((number | number[] | undefined)[] | undefined)[];
  identifier: IdentifierIndex | undefined;
  machine: MachineInstance | undefined;
  relationSourcesByTarget?: RelationSourcePages;
  /**
   * The id openRelationSources flagged last, so a run of pairs with one target flags it once. A
   * handle would not do, since browsers box the larger ones.
   */
  lastFlaggedId: number;
  /** How many entities hold a target of an exclusive relation, kept by putTarget and clearTarget. */
  activePairs: number;
  /** The destroy in which the dying entity left the queries anchored to this relation. */
  exitedAt: number;
  /** Ordered projections of the sources of each target. */
  orderedTraits: TraitInstance<OrderedRelation>[] | undefined;
}

/** What a modifier takes uncalled. A relation is not among them, since a query names its target. */
export type TraitInput = Trait | Identifier;

/** Resolve a type to its backing trait. Identifiers carry no trait data. */
type ExtractTrait<T> = T extends Identifier ? TagTrait : T;

/** Maps modifier inputs to the traits they read. A pair gives none. */
export type ExtractModifierTraits<T extends unknown[]> = T extends [infer First, ...infer Rest]
  ? First extends RelationPair | GlobalModifier
    ? ExtractModifierTraits<Rest>
    : [ExtractTrait<First>, ...ExtractModifierTraits<Rest>]
  : T extends []
    ? []
    : ExtractTrait<Exclude<T[number], RelationPair | GlobalModifier>>[];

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
 * For each entity, by entity page, the world's read count at its last event of one kind. Zero means
 * never. `held` lists the ids of the pages the table holds, lowest first.
 */
export type Stamps = Float64Array[] & { held: number[] };
