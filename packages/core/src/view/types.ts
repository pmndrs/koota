import type { SparseSet } from '@koota/collections';
import type { MarkTest } from '../archetype/types';
import type { Entity } from '../entity/types';
import type { $internal } from '../internal';
import type {
  GlobalModifier,
  IsNotModifier,
  Modifier,
  Query,
  QueryParameter,
  QueryView,
  ReadModifier,
  ReadTerm,
  UnwrapModifierData,
} from '../query/types';
import type { QueryLayoutCache, SelectionLayout } from '../query/types';
import type { Relation, RelationPair, RelationTarget } from '../relation/types';
import type { AoSFactory, CursorSet, Store } from '../storage/types';
import type {
  ExtractSchema,
  IsTag,
  Trait,
  TraitInstance,
  TraitOut,
  TraitRecord,
} from '../trait/types';
import type { WorldContext } from '../world/types';

// Concrete targets only filter. Discovered targets pass one entity or an array by relation policy.
type RelationInstances<
  Exclusive extends boolean,
  Target extends RelationTarget | undefined,
> = Target extends Entity ? [] : [Exclusive extends true ? Entity : readonly Entity[]];

export type InstancesFromParameters<
  T extends QueryParameter[],
  Targets extends boolean = true,
> = T extends [infer First, ...infer Rest]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends false
          ? ExtractSchema<First> extends AoSFactory
            ? [ReturnType<ExtractSchema<First>>]
            : [TraitRecord<First>]
          : []
        : First extends ReadModifier<infer R extends ReadTerm[]>
          ? ReadonlyInstances<InstancesFromParameters<R, false>>
          : First extends GlobalModifier<infer G>
            ? InstancesFromParameters<[G], false>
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
      ...(Rest extends QueryParameter[] ? InstancesFromParameters<Rest, Targets> : []),
    ]
  : [];

/** Read terms hand over values a callback may not write. */
type ReadonlyInstances<T extends unknown[]> = { readonly [K in keyof T]: Readonly<T[K]> };

/** The data traits a parameter list selects, in order. Tags, Not terms and world traits select none. */
export type RowTraitsFromParameters<T extends QueryParameter[]> = T extends [
  infer First,
  ...infer Rest,
]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends true
          ? []
          : [First]
        : First extends ReadModifier<infer R extends ReadTerm[]>
          ? RowTraitsFromParameters<R>
          : First extends GlobalModifier
            ? []
            : First extends Modifier
              ? IsNotModifier<First> extends true
                ? []
                : RowTraitsFromParameters<UnwrapModifierData<First>>
              : []),
      ...(Rest extends QueryParameter[] ? RowTraitsFromParameters<Rest> : []),
    ]
  : [];

/** World traits and projected relation targets come from outside the entity's row. */
type NonRowProjection<P> =
  P extends ReadModifier<infer R>
    ? Extract<R[number], GlobalModifier>
    : Exclude<Extract<P, GlobalModifier | RelationPair>, { target: Entity }>;

type SelectedRowTraits<T extends QueryParameter[]> = QueryParameter[] extends T
  ? Trait[]
  : NonRowProjection<T[number]> extends never
    ? number extends T['length']
      ? Trait[]
      : RowTraitsFromParameters<T>
    : never;

type RowRecord<T extends Trait> =
  ExtractSchema<T> extends AoSFactory ? ReturnType<ExtractSchema<T>> : TraitRecord<T>;

type RowValue<T extends Trait[]> = number extends T['length']
  ? unknown
  : [] extends T
    ? never
    : T extends [infer Only extends Trait]
      ? RowRecord<Only>
      : { [K in keyof T]: RowRecord<T[K]> };

/** One selected trait returns its record. Several return a tuple in selection order. */
export type RowFromParameters<T extends QueryParameter[]> = RowValue<SelectedRowTraits<T>>;

type GetRow<T extends Trait[]> =
  RowValue<T> extends never
    ? never
    : [T] extends [[infer Only extends Trait]]
      ? {
          (entity: Entity): RowRecord<Only>;
          <O extends TraitOut<Only>>(entity: Entity, out: O): O;
        }
      : (entity: Entity, out?: RowValue<T>) => RowValue<T>;

/** The typed get of a view with the parameters given. */
export type RowGetFromParameters<T extends QueryParameter[]> = GetRow<SelectedRowTraits<T>>;

/** Implementation signature behind each view's typed get. */
export type RowGet = (entity: Entity, out?: unknown) => unknown;

/**
 * What a get that may be replaced keeps. A trait that leaves the tables gets the view a new get,
 * and the old one hands every call on to it, so a function read off the view earlier still works.
 */
export type RowGetState = { moved: RowGet | undefined };

/** What a get is compiled from: the view's world and selection and its test of membership. */
export type RowReader = {
  ctx: WorldContext;
  binding: ViewBinding;
  get: RowGet;
  getState: RowGetState | undefined;
  has(entity: Entity): boolean;
};

export type EntityComparator = (a: Entity, b: Entity) => number;
/** Returns a number other than NaN. Do not mutate or retain the borrowed value or change the world. */
export type SortKeySelector<T extends Trait = Trait> = (value: Readonly<TraitRecord<T>>) => number;

/** An entity sequence with access to its selected trait data. */
export interface EntityView<T extends QueryParameter[] = QueryParameter[]> {
  readonly length: number;
  readonly first: Entity | undefined;
  /** Walks the entities present when the loop starts. */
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
  /** Whether the entity is in the view. */
  has(entity: Entity): boolean;
}

/**
 * A query view that keeps an order. It does all a query view does, and what goes entity by
 * entity goes in the order. A walk keeps its starting order. Membership follows the base query,
 * including during a walk.
 */
export interface OrderedView<T extends QueryParameter[] = QueryParameter[]> extends QueryView<T> {
  /** Borrowed read-only array. Refreshes on access unless a view walk is active. */
  readonly entities: readonly Entity[];
  /** The entity at a place in the order. A negative index counts from the end. */
  at(index: number): Entity | undefined;
  select<U extends QueryParameter[]>(...params: U): OrderedView<U>;
  /** Refresh on the next access after active walks finish, including external comparator state. */
  invalidate(): void;
}

/** Explicit edits apply in call order when the outermost defer scope ends. */
export interface MutableOrderedView<T extends QueryParameter[] = []> extends EntityView<T> {
  /** The entity at a place in the order. A negative index counts from the end. */
  at(index: number): Entity | undefined;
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
  /** The storage epoch the binding was last checked in, with what it takes to make it again. */
  epoch: number;
  /** The storage epoch it was last made in. A check that finds none of its traits moved keeps it. */
  built: number;
  ctx: WorldContext | null;
  scope: ViewScope | null;
  /** The buffers of the walks of this binding that are in progress, outermost first, and their count. */
  walkBuffers: IterationBuffers[];
  walkDepth: number;
  params: QueryParameter[];
  traits: Trait[];
  /** The world's instance of each trait, parallel to traits. */
  instances: TraitInstance[];
  stores: Store<any>[];
  /** The instances a walk may write, in trait order. Read traits are left out. */
  written: TraitInstance[];
  /** Data traits, target projections and world traits in query order. All but world tags are callback arguments. */
  projection: (Trait | Projection)[];
  /** Per projection position, the target query match set a pair reads, else undefined. */
  targets: (SparseSet | undefined)[];
  /** What the query last laid out for this selection, made on first use. */
  layout: SelectionLayout | null;
  /** A row walk still needs its columns together after the layout is rebuilt. */
  usesRows: boolean;
  /** The live view a supplier keeps for this selection, created on first use. */
  view: LiveView | null;
  /**
   * The iterators its walks run. A cached binding compiles its own on first use, so its callback
   * site stays monomorphic. Any other shares the set for its projection.
   */
  iterators: ViewIterators | null;
  /** The world tracking revision at which no trait here had a change observer, else -1. */
  untracked: number;
  /**
   * The scope's own walk goes through several lists in turn. Its iterators take the runs of each
   * list from the buffers and continue the callback index from one list into the next.
   */
  chained: boolean;
  /** The scope's row filter, which its walk of rows is compiled with. */
  filter: MarkTest | null;
};

/** What a supplier's live view tells a walk of its sequence. */
export type LiveView = RowReader & {
  source: EntitySource;
  /**
   * The runs of rows that hold the whole sequence, in the placement the selection reads. Each
   * run is a storage page, its first row and the count of entities up to its end. Null when the
   * rows are not consecutive, and then the walk goes entity by entity.
   */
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
  /** The storage the trait had when the entry was made. A trait that moves gets a new entry. */
  storage: object;
};

/**
 * A trait the world itself must hold, handed to a walk like a trait of the row. A tag only gates
 * the walk. Interned like a pair's entry.
 */
export type GlobalProjection = {
  instance: TraitInstance;
  mode: 'global';
  storage: object;
};

/**
 * A trait a walk reads and never writes. Read is a trait of the row, which stays among the walked
 * traits. GlobalRead is the world's value, read once per walk. Interned like a pair's entry.
 */
export type ReadProjection = {
  instance: TraitInstance;
  mode: 'read' | 'globalRead';
  storage: object;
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
 * What a supplier of entities offers beyond the sequence. Selections resolve against it. A query
 * is one. A list that an ordered relation keeps has none.
 */
export type ViewScope = {
  isTracking: boolean;
  /** Selections already resolved, so the same one is bound once. */
  viewBindings: ViewBinding[];
  filters: { pairs: readonly TargetFilter[] } | null;
  /** The query's trait masks, used to know when selected table traits are always present. */
  masks: number[];
  /** The lists the scope's sequence lies in, when it lies in more than its own. */
  nodes: readonly unknown[] | null;
  /**
   * The marks a row must have and must lack to be in the sequence when the sequence is walked as
   * rows. Null when every row is in.
   */
  rowFilter: MarkTest | null;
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
  readonly guard: { readers: number };
  readonly result: { value: Entity; done: boolean };
}

export type Iterate<R = void> = (
  ctx: WorldContext,
  entities: readonly Entity[],
  length: number,
  callback: Callback,
  buffers: IterationBuffers,
  stores: Store<any>[],
  /** The index the callback receives for the first entity. */
  base: number
) => R;

export type ViewIterators = {
  /** Flushes borrowed tuples after each callback. */
  each: Iterate;
  /**
   * Also records changes to observed traits, after the ones already recorded, and returns the
   * number of changes.
   */
  track: (...args: [...Parameters<Iterate>, changed: number]) => number;
  /**
   * Walks every list in the buffers in turn, each as its runs of rows when it has them. Only a
   * scope with rows puts lists there, so any other set has none.
   */
  lists:
    | ((
        ctx: WorldContext,
        count: number,
        callback: Callback,
        buffers: IterationBuffers,
        stores: unknown[]
      ) => void)
    | undefined;
  /** The same walk of every list with a change observer. Returns the number of changes. */
  tracks:
    | ((
        ctx: WorldContext,
        count: number,
        callback: Callback,
        buffers: IterationBuffers,
        stores: unknown[]
      ) => number)
    | undefined;
  /**
   * Makes the walk of runs of rows for a set of buffers, which keep it. Undefined when the
   * selection cannot be walked row by row.
   */
  bind: ((buffers: IterationBuffers, stores: unknown[]) => DenseWalk<void>) | undefined;
  /** Whether the selection can be walked row by row, as runs of rows. */
  ranged: boolean;
  /**
   * Makes the walk by page of entity ids for a set of buffers. Undefined unless every selected
   * trait is stored by entity id.
   */
  bindPages: ((buffers: IterationBuffers, stores: unknown[]) => PagedWalk) | undefined;
};

export type IteratorCache = {
  keys: WeakMap<object, IteratorCache>;
  iterators: ViewIterators | undefined;
};

export type PagedWalk = (
  ctx: WorldContext,
  callback: Callback,
  pages: QueryLayoutCache,
  base: number
) => void;

export type DenseWalk<R> = (ctx: WorldContext, callback: Callback, runs: number[], base: number) => R;

export type IterationBuffers = {
  /** The build of the binding the buffers were prepared for. */
  built: number;
  /** Counted walkers bound to the plain and change-detecting records owned by this checkout. */
  dense: DenseWalk<void> | undefined;
  denseTracked: DenseWalk<number> | undefined;
  /** The walk by page of entity ids, bound like the counted walkers. */
  paged: PagedWalk | undefined;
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
  changedTraits: Trait[];
  /** The pool the buffers were created for and return to. */
  pool: IterationBufferPool;
  /** The sequence guard of the walk in progress. */
  guard: WalkGuard | null;
  /**
   * The sequence a guarded walk reads and the array it had when the walk started. The walk counts
   * as a reader of that array until it has read its last row.
   */
  source: EntitySource | null;
  reading: readonly number[] | null;
  /**
   * A sequence that lies in several lists, put here by its supplier for one walk. Each list
   * comes with the count of it to walk and its runs, if it lies in any.
   */
  lists: (readonly Entity[])[];
  lengths: number[];
  listRuns: (number[] | null)[];
};

/**
 * Buffers for walks that nest. A walk takes the set at the current depth and gives it back by
 * stepping the depth down, so a walk that does not nest uses the first set every time.
 */
export type IterationBufferPool = { walkBuffers: IterationBuffers[]; walkDepth: number };
