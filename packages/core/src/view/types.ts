import type { SparseSet } from '@koota/collections';
import type { Entity } from '../entity/types';
import type { $internal } from '../internal';
import type {
  GlobalModifier,
  IsNotModifier,
  Modifier,
  PageStoresFromParameters,
  Query,
  QueryParameter,
  ReadModifier,
  ReadTerm,
  RowWalks,
  UnwrapModifierData,
} from '../query/types';
import type { Relation, RelationPair, RelationTarget } from '../relation/types';
import type { AoSFactory, CursorSet, Store } from '../storage/types';
import type { ExtractSchema, IsTag, Trait, TraitInstance, TraitRecord } from '../trait/types';
import type { WorldContext } from '../world/types';

// Concrete targets only filter. Discovered targets pass one entity or an array by relation policy.
type RelationInstances<
  Exclusive extends boolean,
  Target extends RelationTarget | undefined,
> = Target extends Entity ? [] : [Exclusive extends true ? Entity : readonly Entity[]];

export type InstancesFromParameters<
  T extends QueryParameter[],
  Targets extends boolean = true,
  Rows extends boolean = true,
> = T extends [infer First, ...infer Rest]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends false
          ? ExtractSchema<First> extends AoSFactory
            ? [ReturnType<ExtractSchema<First>>]
            : [Rows extends true ? WalkRecord<First> : TraitRecord<First>]
          : []
        : First extends ReadModifier<infer R extends ReadTerm[]>
          ? ReadonlyInstances<InstancesFromParameters<R, false>>
          : First extends GlobalModifier<infer G>
            ? InstancesFromParameters<[G], false, false>
            : First extends Modifier
              ? IsNotModifier<First> extends true
                ? []
                : InstancesFromParameters<UnwrapModifierData<First>, false>
              : Targets extends true
                ? First extends RelationPair
                  ? RelationInstances<
                      First['relation'][typeof $internal]['exclusive'],
                      First['target']
                    >
                  : []
                : []),
      ...(Rest extends QueryParameter[] ? InstancesFromParameters<Rest, Targets, Rows> : []),
    ]
  : [];

/**
 * The record a walk hands over for a schema trait. Its at moves a companion record to another
 * entity and returns it, leaving this one on its own row.
 */
export type WalkRecord<T extends Trait> = TraitRecord<T> & {
  at(entity: Entity): Readonly<TraitRecord<T>>;
};

/** Read terms hand over values a callback may not write. */
type ReadonlyInstances<T extends unknown[]> = { [K in keyof T]: Readonly<T[K]> };

export type EntityComparator = (a: Entity, b: Entity) => number;
/** Returns a number other than NaN. Do not mutate or retain the borrowed value or change the world. */
export type SortKeySelector<T extends Trait = Trait> = (value: Readonly<TraitRecord<T>>) => number;

/** Reads one trait of any entity that holds it, without allocating. */
export type TraitCursor<T extends Trait = Trait> = {
  /**
   * Moves the cursor to the entity and returns its record, which reads that entity's data until
   * the next move. The entity must hold the trait. The record is read only.
   */
  at(entity: Entity): Readonly<TraitRecord<T>>;
};

/** An entity sequence with borrowed access to its trait data. */
export interface EntityView<T extends QueryParameter[] = QueryParameter[]> {
  readonly length: number;
  readonly first: Entity | undefined;
  [Symbol.iterator](): IterableIterator<Entity>;
  toArray(): Entity[];
  forEach(callback: (entity: Entity, index: number) => void): void;
  /** Returns a new array of callback results in view order. */
  map<U>(callback: (entity: Entity, index: number) => U): U[];
  /**
   * Relation target arrays are read only and hold until the callback returns. A wildcard pair
   * passes the relation's own list, so writing to it corrupts the relation.
   */
  each(callback: (...args: [...InstancesFromParameters<T>, Entity, number]) => void): this;
  /** Selects accessors without filtering. Every entity must carry the selected traits. */
  select<U extends QueryParameter[]>(...params: U): EntityView<U>;
  /**
   * A cursor that reads a trait of any entity, such as a neighbor or a relation target found
   * during a walk. Make it once and move it with at.
   */
  cursor<C extends Trait>(trait: C): TraitCursor<C>;
}

/** A query's derived order, shared by its selections. */
export interface OrderedView<T extends QueryParameter[] = QueryParameter[]> extends EntityView<T> {
  /** Borrowed read-only array. Refreshes on access unless a view walk is active. */
  readonly entities: readonly Entity[];
  /** The entity at a place in the order. A negative index counts from the end. */
  at(index: number): Entity | undefined;
  /** Destroy the live entities in the current sorted order, respecting defer scopes. */
  destroyAll(): void;
  /**
   * Walks the rows in the sorted order. The callback gets each selected trait's columns and the
   * row, which indexes them all. The query must require each selected trait. Writes to a column
   * tell no one.
   */
  eachRow(callback: (...args: [...PageStoresFromParameters<T>, row: number]) => void): this;
  select<U extends QueryParameter[]>(...params: U): OrderedView<U>;
  /** Refresh on the next access after active walks finish, including external comparator state. */
  invalidate(): void;
}

/** Explicit edits apply in call order when the outermost defer scope ends. */
export interface MutableOrderedView<T extends QueryParameter[] = []> extends EntityView<T> {
  /** The entity at a place in the order. A negative index counts from the end. */
  at(index: number): Entity | undefined;
  has(entity: Entity): boolean;
  indexOf(entity: Entity): number;
  add(entity: Entity): this;
  insert(entity: Entity, index: number): this;
  remove(entity: Entity): boolean;
  clear(): void;
  moveTo(entity: Entity, index: number): this;
  sort(compare: EntityComparator): this;
  reverse(): this;
}

/** Resolves selected parameters to the stores and relation targets a view reads, in callback order. */
export type ViewBinding = {
  /** Reusable buffers for simultaneous walks of this binding. */
  iterationBuffers: IterationBuffers | undefined;
  params: QueryParameter[];
  traits: Trait[];
  stores: Store<any>[];
  /** The world's instance of each trait a walk may write, in trait order. Read traits are left out. */
  written: TraitInstance[];
  /** Data traits, target projections and world traits in query order. All but world tags are callback arguments. */
  projection: (Trait | Projection)[];
  /** Per projection position, the target query match set a pair reads, else undefined. */
  targets: (SparseSet | undefined)[];
  /** The live view a supplier keeps for this selection, created on first use. */
  view: { source: EntitySource } | null;
  /**
   * The iterators its walks run. A cached binding compiles its own on first use, so its callback
   * site stays monomorphic. Any other shares the set for its projection.
   */
  iterators: ViewIterators | null;
  /** The world tracking revision at which no trait here had a change observer, else -1. */
  untracked: number;
  /** The compiled walks of eachRow, made on first use. */
  rowWalks: RowWalks | null;
  /** The version of the query the last eachRow walk found. */
  rowsWalkedAt: number;
  /** Why eachRow refuses this selection, empty when it does not, null until it is first asked. */
  rowRefusal: string | null;
};

/**
 * How a required pair reaches the callback. Entries are interned per instance and mode so
 * bindings and iterator caches can compare them by identity. Slot passes what the relation
 * stores for the entity, the one target of an exclusive relation or the live target list of any
 * other. Filter snapshots the targets inside the pair's target query match set.
 */
export type TargetProjection = {
  instance: TraitInstance;
  mode: 'slot' | 'filter';
};

/**
 * A trait the world itself must hold, handed to a walk like a trait of the row. A tag only gates
 * the walk. Interned like a pair's entry.
 */
export type GlobalProjection = {
  instance: TraitInstance;
  mode: 'global';
};

/**
 * A trait a walk reads and never writes. Read is a trait of the row, which stays among the walked
 * traits. GlobalRead is the world's value, read once per walk. Interned like a pair's entry.
 */
export type ReadProjection = {
  instance: TraitInstance;
  mode: 'read' | 'globalRead';
};

/** A callback argument that is not a walked trait handed over for writing. */
export type Projection = TargetProjection | GlobalProjection | ReadProjection;

/** A filter a supplier applies to the targets of a pair, with the set of targets that pass it. */
export type TargetFilter = {
  relation: Relation<any>;
  targetQuery?: readonly unknown[];
  resolvedTargetQuery: Query<QueryParameter[]> | undefined;
  targetQueryMatches: SparseSet | undefined;
};

/**
 * What a supplier of entities offers beyond the sequence. Selections resolve against it, and a
 * derived order reads its version to tell when the sequence changed. A query is one. A list that
 * an ordered relation keeps has none.
 */
export type ViewScope = {
  /** Selections already resolved, so the same one is bound once. */
  viewBindings: ViewBinding[];
  filters: { pairs: readonly TargetFilter[] } | null;
  version: number;
};

/** The live prefix of an entity sequence. Storage stays indexed by entity id. */
export type EntitySource = {
  readonly dense: readonly number[];
  readonly length: number;
};

/**
 * Counts the callback walks and open for...of iterators reading a sequence, so whatever supplies
 * the sequence keeps their array stable until they finish.
 */
export type WalkGuard = {
  iterating: number;
  readers: number;
};

export type Callback = (...args: any[]) => void;

/** Walks the membership present when the loop started. */
export interface ViewIterator extends IterableIterator<Entity> {
  index: number;
  readonly length: number;
  readonly dense: readonly number[];
  readonly source: EntitySource;
  readonly guard: { readers: number } | null;
  readonly result: { value: Entity; done: boolean };
}

export type Iterate<R = void> = (
  ctx: WorldContext,
  source: EntitySource,
  length: number,
  callback: Callback,
  buffers: IterationBuffers,
  stores: Store<any>[]
) => R;

export type ViewIterators = {
  /** Flushes borrowed tuples after each callback. */
  each: Iterate;
  /** Also records changes to observed traits and returns the number of changes. */
  track: Iterate<number>;
};

export type IteratorCache = {
  keys: WeakMap<Trait | Projection, IteratorCache>;
  iterators: ViewIterators | undefined;
};

export type IterationBuffers = {
  /** Projection the records and iterators were prepared for. */
  binding: ViewBinding | undefined;
  /** The cursors of each SoA trait by kind, undefined for other traits. */
  cursors: (CursorSet | undefined)[];
  /** Reusable filtered target arrays for this active walk, indexed by projection position. */
  targetSnapshots: Entity[][];
  /** The cursor, copy or stored value of each world trait this walk hands over, by projection position. */
  globals: unknown[];
  iterators: ViewIterators | undefined;
  /** Whether each written trait has a change observer for this walk. */
  tracked: boolean[];
  atomicSnapshots: { keys: string[]; values: any[]; count: number }[];
  changedEntities: Entity[];
  /** Projection slots paired with changed entities. A missing trait is skipped at delivery. */
  changedSlots: number[];
  next: IterationBuffers | undefined;
  /** The pool the buffers were created for and return to. */
  pool: IterationBufferPool;
  /** The sequence guard of the walk in progress. */
  guard: WalkGuard | null;
};

export type IterationBufferPool = { iterationBuffers: IterationBuffers | undefined };
