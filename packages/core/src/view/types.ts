import type { SparseSet } from '@koota/collections';
import type { MarkTest } from '../archetype/types';
import type { Entity } from '../entity/types';
import type { $internal } from '../internal';
import type {
  GlobalModifier,
  IndexModifier,
  IsNotModifier,
  Modifier,
  Query,
  QueryParameter,
  QueryView,
  ReadModifier,
  ReadTerm,
  RowModifier,
  SelfModifier,
  SelectionModifier,
  ArchetypeHandle,
  ArchetypeModifier,
  UnwrapModifierData,
} from '../query/types';
import type { QueryLayout, SelectionLayout } from '../query/types';
import type { Relation, RelationPair, RelationTarget } from '../relation/types';
import type { CursorSet, Store, Table } from '../storage/types';
import type { SystemScope } from '../system/types';
import type { Cursor, IsTag, ReadonlyCursor, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';

// Concrete targets only filter. Discovered targets pass one entity or an array by relation policy.
type RelationInstances<
  Exclusive extends boolean,
  Target extends RelationTarget | undefined,
> = Target extends Entity ? [] : [Exclusive extends true ? Entity : readonly Entity[]];

/** The traits of a Global. A trait typed any infers a list of no known length and stands for one. */
type GlobalTraits<T extends Trait[]> = number extends T['length'] ? [T[number]] : T;

/**
 * What each hands its callback and get hands back for a selection. A trait in a Read term comes
 * as a cursor a callback may not write.
 */
export type InstancesFromParameters<
  T extends QueryParameter[],
  Walk extends boolean = true,
  Read extends boolean = false,
> = T extends [infer First, ...infer Rest]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends false
          ? [Read extends true ? ReadonlyCursor<First> : Cursor<First>]
          : []
        : First extends SelfModifier | IndexModifier
          ? Walk extends true
            ? [First extends SelfModifier ? Entity : number]
            : []
          : First extends ReadModifier<infer R extends ReadTerm[]>
            ? InstancesFromParameters<R, false, true>
            : First extends GlobalModifier<infer G extends Trait[]>
              ? InstancesFromParameters<GlobalTraits<G>, false, Read>
              : First extends RowModifier
                ? [number]
                : First extends ArchetypeModifier
                  ? [ArchetypeHandle]
                  : First extends Modifier
                    ? IsNotModifier<First> extends true
                      ? []
                      : InstancesFromParameters<UnwrapModifierData<First>, false, Read>
                    : Walk extends true
                      ? First extends RelationPair
                        ? RelationInstances<
                            First['relation'][typeof $internal]['exclusive'],
                            First['target']
                          >
                        : []
                      : []),
      ...(Rest extends QueryParameter[] ? InstancesFromParameters<Rest, Walk, Read> : []),
    ]
  : [];

/** World traits and projected relation targets come from outside the entity's row. */
type OutsideRow<P> =
  P extends ReadModifier<infer R>
    ? Extract<R[number], GlobalModifier>
    : Exclude<Extract<P, GlobalModifier | RelationPair>, { target: Entity }>;

type LookupValue<I extends unknown[]> = number extends I['length']
  ? unknown
  : I extends []
    ? never
    : I extends [infer Only]
      ? Only
      : I;

/**
 * What a view's get hands over for an entity: what each hands its callback for the selected
 * traits. One value comes alone and several as a list in selection order. A selection that
 * takes a value from outside the entity's row has no get.
 */
export type ViewGet<T extends QueryParameter[]> = QueryParameter[] extends T
  ? (entity: Entity) => unknown
  : OutsideRow<T[number]> extends never
    ? LookupValue<InstancesFromParameters<T, false>> extends never
      ? never
      : (entity: Entity) => LookupValue<InstancesFromParameters<T, false>>
    : never;

/** What each calls. A selection of no known length takes any callback. */
export type EachCallback<T extends QueryParameter[]> = number extends T['length']
  ? (...args: any[]) => void
  : (...args: InstancesFromParameters<T>) => void;

/** Implementation signature behind each view's typed get. */
export type Lookup = (entity: Entity) => unknown;

/** Whether a trait the lookup reads has changed storage since. Written once, when it has. */
export type LookupState = { moved: boolean };

/** What a lookup is compiled from: the view's world and selection and its test of membership. */
export type LookupView = {
  ctx: WorldContext;
  binding: ViewBinding;
  /** The view's lookup, made with the view, and its state, which is gone once it is retired. */
  get: Lookup;
  lookupState: LookupState | undefined;
  has(entity: Entity): boolean;
};

export type EntityComparator = (a: Entity, b: Entity) => number;
/** Returns a number other than NaN. Do not mutate or retain the borrowed value or change the world. */
export type SortKeySelector<T extends Trait = Trait> = (value: ReadonlyCursor<T>) => number;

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
   * Passes only the selected values in term order. Self selects the current entity and Index
   * its zero-based position in this walk.
   * Relation target arrays are read only and hold until the callback returns. A wildcard pair
   * passes the relation's own list, so writing to it corrupts the relation.
   */
  each(callback: EachCallback<T>): this;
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
  /** Selections inherit the system that first requested the view. */
  system: SystemScope | null;
  /** The parameters belong to one place in the code, which shares this binding with no other. */
  own: boolean;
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
  /** Data traits, targets, world traits, Row, Self and Index in query order. All but world tags are callback arguments. */
  projection: (Trait | Projection)[];
  /** Per projection position, the target query match set a pair reads, else undefined. */
  targets: (SparseSet | undefined)[];
  /** What the query last laid out for this selection, made on first use. */
  layout: SelectionLayout | null;
  /** The live view a supplier keeps for this selection, created on first use. */
  view: LiveView | null;
  /**
   * The views of a target shape for this selection, by the page and offset of the target's id.
   * A view stays until another entity on its target's id is read.
   */
  targetViews: ((TargetedView | undefined)[] | undefined)[] | null;
  /**
   * The iterators its walks run. A cached binding compiles its own on first use, so its callback
   * site stays monomorphic. Any other shares the set for its projection.
   */
  iterators: ViewIterators | null;
  /** The world tracking revision at which no trait here had a change observer, else -1. */
  untracked: number;
  /** The round of the world's schedule in which a walk of this binding last took a step, else -1. */
  round: number;
  /** The scope walks several lists in turn, taking runs of rows from its buffers. */
  chained: boolean;
  /** The scope's row filter, which its walk of rows is compiled with. */
  filter: MarkTest | null;
};

/** What a supplier's live view tells a walk of its sequence. */
export type LiveView = LookupView & {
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
  type: 'slot' | 'filter';
  /** The storage the trait had when the entry was made. A trait that moves gets a new entry. */
  storage: object;
};

/**
 * A trait the world itself must hold, handed to a walk like a trait of the row. A tag only gates
 * the walk, and so does GlobalAbsent, which the world must lack. Interned like a pair's entry.
 */
export type GlobalProjection = {
  instance: TraitInstance;
  type: 'global' | 'globalAbsent';
  storage: object;
};

/**
 * A trait a walk reads and never writes. Read is a trait of the row, which stays among the walked
 * traits. GlobalRead is the world's value, read once per walk. Interned like a pair's entry.
 */
export type ReadProjection = {
  instance: TraitInstance;
  type: 'read' | 'globalRead';
  storage: object;
};

/** An entry that reads a trait of the world, so it is interned for where the trait is stored. */
export type TraitProjection = TargetProjection | GlobalProjection | ReadProjection;

/** A callback argument that is not a walked trait handed over for writing. */
export type Projection = TraitProjection | SelectionModifier;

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

/** A view of a target shape, which is kept for the target it reads. */
export type TargetedView = LookupView & { readonly target: Entity };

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
  stores: Store<any>[]
) => R;

export type ViewIterators = {
  /** Flushes borrowed tuples after each callback. */
  each: Iterate;
  /** Records changes to observed traits and returns the number of changes. */
  track: Iterate<number>;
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
  /**
   * Makes the walk that hands a kernel the columns of each run. Undefined unless every selected
   * trait is a schema trait the query requires in its tables.
   */
  columns: ((buffers: IterationBuffers, stores: unknown[]) => DenseWalk<void>) | undefined;
  /** The same for a kernel that reads typed columns. Undefined when no trait has one. */
  typed: ((buffers: IterationBuffers, stores: unknown[]) => DenseWalk<void>) | undefined;
  /** The same for a kernel that takes the rows which pass a test of marks, 32 at a time. */
  marked: ((buffers: IterationBuffers, stores: unknown[]) => DenseWalk<void>) | undefined;
};

export type IteratorCache = {
  keys: WeakMap<object, IteratorCache>;
  iterators: ViewIterators | undefined;
};

export type PagedWalk = (ctx: WorldContext, callback: Callback, pages: QueryLayout) => void;

export type DenseWalk<R> = (ctx: WorldContext, callback: Callback, runs: number[]) => R;

export type IterationBuffers = {
  /** The build of the binding the buffers were prepared for. */
  built: number;
  /** Counted walkers bound to the plain and change-detecting records owned by this checkout. */
  dense: DenseWalk<void> | undefined;
  denseTracked: DenseWalk<number> | undefined;
  /** The walk by page of entity ids, bound like the counted walkers. */
  paged: PagedWalk | undefined;
  /** The walk that hands a kernel the columns of each run, bound like the counted walkers. */
  columns: DenseWalk<void> | undefined;
  /** The same walk for a kernel that reads typed columns. */
  typed: DenseWalk<void> | undefined;
  /** The same walk for a kernel that takes its rows as words of marks. */
  marked: DenseWalk<void> | undefined;
  /** The rows a kernel is given as words of marks, each after the first row it stands for. */
  words: Int32Array;
  /** The traits a kernel asks the entity of each row for. It gets their marks in the same order. */
  tests: Trait[] | undefined;
  /** The tables of each query a kernel walks at every row. */
  inner: Table[][] | undefined;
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
  /** An empty list for a walk that reads no entity from one. */
  noEntities: Entity[];
  /**
   * The writes a tracked walk found, as the entity and the place of its trait in the binding.
   * Both are long enough for every row of the walk before it starts, so noting one is two
   * stores into typed memory.
   */
  changes: Int32Array;
  changeTraits: Uint16Array;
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
