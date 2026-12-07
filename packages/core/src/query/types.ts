import type { $stable } from '../internal';
import type { SparseSet } from '@koota/collections';
import type { Entity } from '../entity/types';
import type { Identifier, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { Relation, RelationPair } from '../relation/types';
import type {
  ExtractStore,
  IsTag,
  Trait,
  TraitInput,
  TraitInstance,
  TraitRecord,
} from '../trait/types';
import type {
  EntityComparator,
  EntityView,
  OrderedView,
  RowFromParameters,
  SortKeySelector,
  ViewBinding,
} from '../view/types';
import type { WorldContext } from '../world/types';
import type { $modifier, $parameters, $query } from './query';

export type QueryModifier = (...components: Trait[]) => Modifier;
export type QueryParameter =
  Trait | RelationPair | Identifier | IdentifierPair | ReturnType<QueryModifier>;
export type QuerySubscriber = (entity: Entity) => void;
/** A relation filter runs after every query it reads has finished updating. */
export type QueryInputs = {
  depth: number;
  query: QueryInstance;
  subjects: SparseSet | undefined;
  tracked: SparseSet | undefined;
};

/** A queued event keeps this record, so unsubscribing cancels the delivery. */
export type QuerySubscription = { callback: QuerySubscriber | undefined };

export type QuerySubscriptions = Map<QuerySubscriber, QuerySubscription> & {
  delivery: QuerySubscription | undefined;
  dependents: QuerySubscriber[] | undefined;
};
export type QueryUnsubscriber = () => void;

/**
 * Live view over the entities matching a query. It reflects later changes, allocates nothing per
 * run and promises no order. Walk it with each, count it with length, or call toArray for a list
 * you own. Sort it for an order.
 */
export interface QueryView<T extends QueryParameter[] = QueryParameter[]> extends EntityView<T> {
  /** Destroys the entities in the query, respecting defer scopes. */
  destroyAll(): void;
  /**
   * Reads the row of an entity in the query, such as a neighbor found during a walk. One trait
   * reads as its record, several as a tuple. The entity must be in the query, so check with has
   * when it may not be. The result is read only and borrowed until the next get on this view.
   */
  get(entity: Entity): RowFromParameters<T>;
  /** Whether the entity is in the query. */
  has(entity: Entity): boolean;
  /**
   * Walks the query row by row. The callback gets each selected trait's columns and the row,
   * which indexes them all. The query must require each selected trait. Writes to a column tell
   * no one.
   */
  eachRow(callback: (...args: [...PageStoresFromParameters<T>, row: number]) => void): this;
  select<U extends QueryParameter[]>(...params: U): QueryView<U>;
  /** Caches a derived order. Omit deps or pass [] to sort on every access. */
  sort(compare: EntityComparator, deps?: readonly Trait[]): OrderedView<T>;
  /**
   * Stable ascending order by a numeric key other than NaN, read once per entity on refresh.
   * Tracks the key trait automatically. Every entity must carry it. Reuse the selector to share the view.
   */
  sortBy<C extends Trait>(trait: C, selector: SortKeySelector<C>): OrderedView<T>;
}

export type UnwrapModifierData<T> = T extends Modifier<infer C> ? C : never;

export type IsNotModifier<T> =
  T extends Modifier<Trait[], infer TType> ? (TType extends 'not' ? true : false) : false;

export type QueryHash = string;

export type Query<T extends QueryParameter[] = QueryParameter[]> = {
  readonly [$query]: true;
  readonly [$stable]: true;
  /** Public read-only ID for fast array lookups */
  readonly id: number;
  /** Hash string for deduplication */
  readonly hash: QueryHash;
  /** Query parameters for creating instances */
  readonly parameters: T;
  readonly [$parameters]: T;
};

export type ResolvedRelationFilter = RelationPair & {
  /**
   * How the pair counts toward a match: 1 required, 2 forbidden, 3 one of the or terms. A pair
   * with term 4 belongs to a tracking modifier. Term 5 belongs to a negated or branch.
   */
  term: 1 | 2 | 3 | 4 | 5;
  resolvedTargetQuery: Query<QueryParameter[]> | undefined;
  targetQueryMatches: SparseSet | undefined;
};

export type Modifier<TTrait extends Trait[] = Trait[], TType extends string = string> = {
  [$modifier]: true;
  type: TType;
  id: number;
  traits: TTrait;
  traitIds: number[];
  /** Pairs with a specific target or target query. */
  pairs: RelationPair[] | null;
  /** Modifiers nested in an Or modifier. */
  modifiers: Modifier[] | null;
  /** The inputs it was created from when every call with them returns this modifier. */
  inputs: readonly unknown[] | null;
  /** True when it is shared, so every call with its inputs returns this object. */
  [$stable]: boolean;
};

/** Reads one borrowed trait value. The predicate must be pure and must not retain the value. */
export type ValuePredicate<T extends Trait = Trait> = (value: Readonly<TraitRecord<T>>) => boolean;

export type WhereModifier = Modifier<[], 'where'> & {
  inputs: readonly [Trait, ValuePredicate];
};

/** Selects the world's own value of a trait. It joins no membership. */
export type GlobalModifier<T extends Trait = Trait> = Modifier<[], 'global'> & {
  inputs: readonly [T];
};

/** A term a walk can be handed read only. */
export type ReadTerm = Trait | GlobalModifier;

/**
 * Hands a walk the value of each of its terms read only, in the order given. A trait is required
 * like the bare trait. A Global selects the world's value.
 */
export type ReadModifier<T extends ReadTerm[] = ReadTerm[]> = Modifier<Trait[], 'read'> & {
  inputs: readonly [...T];
};

export type ValueFilter = { instance: TraitInstance; test: (eid: number) => boolean };

/** Parameter types that can be passed to Or modifier */
export type OrParameter = TraitInput | RelationPair | Modifier;

/** Or modifier that can contain both traits and nested modifiers */
export type OrModifier<T extends OrParameter[] = OrParameter[]> = Modifier<
  ExtractTraitsFromOrParams<T>,
  'or'
>;

/** Extract traits from Or parameters (filters out modifiers) */
type ExtractTraitsFromOrParams<T extends OrParameter[]> = T extends [infer First, ...infer Rest]
  ? First extends Trait
    ? Rest extends OrParameter[]
      ? [First, ...ExtractTraitsFromOrParams<Rest>]
      : [First]
    : Rest extends OrParameter[]
      ? ExtractTraitsFromOrParams<Rest>
      : []
  : [];

/**
 * Unified tracking group that supports both AND and OR logic.
 * Replaces the old separate tracking arrays and OrTrackingGroup.
 */
export type TrackingGroup = {
  /** Whether all traits must match (and) or any trait can match (or) */
  logic: 'and' | 'or';
  /** The type of tracking event */
  type: EventType;
  /** Tracking modifier ID for snapshot/mask lookups */
  id: number;
  /** Bitmasks indexed by generationId */
  bitmasks: (number | undefined)[];
  /** Per-entity tracker state indexed by [generationId][pageId][offset] */
  trackers: Uint32Array[][];
  /** The group tracks one trait, so a hit on it satisfies the group. */
  single: boolean;
  /**
   * A group tracks trait bits or relation pairs, never both. A pair group lists its pairs here
   * and gives each one bit by position, kept under generation 0 of bitmasks and trackers. Code
   * that reads bitmasks as trait bits skips pair groups.
   */
  pairs: ResolvedRelationFilter[] | null;
};

export type QueryInstance<T extends QueryParameter[] = QueryParameter[]> = {
  version: number;
  ctx: WorldContext;
  parameters: T;
  /** The candidate entity must own the key in every identifier term. */
  identifierFilters: IdentifierPair[] | undefined;
  /**
   * An event can reach the query for an entity it already holds, through an or term, a relation
   * filter or an identifier. A query of plain traits is only reached when one of its bits flips.
   */
  rechecks: boolean;
  /** The multi-trait add that last settled the query, so one add matches it once. */
  settled: number;
  hash: QueryHash;
  queryId: number;
  traits: Trait[];
  /** Every trait instance the query joins, deduplicated when registering its list slots. */
  traitInstances: TraitInstance[];
  /** Four entries per mask generation the query reads: generation id, required, forbidden and or bits. */
  masks: number[];
  /** Unified tracking groups with explicit AND/OR logic */
  trackingGroups: TrackingGroup[];
  /** Entities matching the query. A tracking query accumulates its next batch here. */
  entities: SparseSet;
  /** The set results read. Aliases entities for plain queries, swaps with it for tracking ones. */
  exposed: SparseSet;
  /** Callback walks in progress over the results. A nested run keeps the exposed batch while it is nonzero. */
  iterating: number;
  /** Active readers of the exposed array. A removal detaches it while nonzero. */
  readers: number;
  isTracking: boolean;
  /**
   * Holds a Removed term. Its other terms read the traits a dead entity died with, and its
   * pending and exposed batches are trimmed when the retention cap evicts an entity.
   */
  retains: boolean;
  /** Relation and or filters beyond the ordinary static mask table, allocated only when needed. */
  filters: {
    pairs: ResolvedRelationFilter[];
    /** Reconciles a write against one value predicate and plain trait requirements. */
    reconcileWrite: ((ctx: WorldContext, entity: Entity) => void) | null;
    valueRevision: number;
    requiredValues: ValueFilter[] | null;
    orValues: ValueFilter[] | null;
    /** Null without a static or term, otherwise positive and single absent alternatives. */
    orMasks: number[] | null;
    /** Each branch requires every listed trait and pair to be absent. */
    not: { masks: number[]; pairs: ResolvedRelationFilter[] }[];
    /** Null without tracked alternatives, 'and' with outer trackers, 'or' with alternatives only. */
    tracking: 'or' | 'and' | null;
  } | null;
  /** Changed terms indexed by mask generation, for direct write dispatch. */
  changedMasks: number[];
  /** Position in the world's list of queries that spawn and destroy visit, or -1 when not listed. */
  notIndex: number;
  /** Inline tree entries to prune when a concrete relation target destroys this query. */
  inlineNodes: InlineQueryNode[] | null;
  /**
   * Requires a pair with a concrete target, so it can only hold sources of that target. It joins
   * no trait list and is reconciled through the targets of the entity an event concerns.
   */
  anchored: boolean;
  /** Position in each trait list the query joined, trait lists first, then one per relation filter. */
  listSlots: number[];
  cleanup: QueryUnsubscriber[] | null;
  /** Pending changes to relation-filter inputs, ordered from targets to sources. */
  inputs: QueryInputs | null;
  addSubscriptions: QuerySubscriptions | null;
  removeSubscriptions: QuerySubscriptions | null;
  layoutCache: QueryLayoutCache | null;
  viewBindings: ViewBinding[];
};

export type EventType = 'add' | 'remove' | 'change';

export type ModifierInput = TraitInput | RelationPair | Modifier;

/** Modifiers shared by every call with the same inputs, listed under their first input. */
export type ModifierCache = WeakMap<object, Modifier[]>;

/** A query's entities by page of ids. Each page has a run of offsets, the ids' places in it. */
export type QueryLayout = {
  pageCount: number;
  pageIds: Uint32Array;
  pageStarts: Uint32Array;
  pageCounts: Uint16Array;
  /** The first offset of a page whose ids follow one another in the list, and -1 for any other. */
  pageFirsts: Int32Array;
  offsets: Uint16Array;
};

export type QueryLayoutCache = QueryLayout & { version: number };

export type RowCallback = (...args: any[]) => void;
/** The walks of eachRow: by page of ids, and through the query's own list of entities. */
export type RowWalks = {
  byPage: (callback: RowCallback, layout: QueryLayout) => void;
  byList: (
    callback: RowCallback,
    entities: readonly number[],
    length: number,
    ownedPages: number[]
  ) => void;
};

export type StoresFromParameters<T extends QueryParameter[]> = T extends [infer First, ...infer Rest]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends true
          ? []
          : [ExtractStore<First>]
        : First extends ReadModifier<infer R extends ReadTerm[]>
          ? StoresFromParameters<R>
          : First extends GlobalModifier
            ? []
            : First extends Modifier
              ? IsNotModifier<First> extends true
                ? []
                : StoresFromParameters<UnwrapModifierData<First>>
              : []),
      ...(Rest extends QueryParameter[] ? StoresFromParameters<Rest> : []),
    ]
  : [];

/** The columns eachRow hands out for one trait: a list per field, or the list of records. */
type StorePage<S> = S extends unknown[][]
  ? S[number]
  : { [P in keyof S]: S[P] extends unknown[] ? S[P][number] : never };

export type PageStores<T extends unknown[]> = { [K in keyof T]: StorePage<T[K]> };

export type PageStoresFromParameters<T extends QueryParameter[]> = PageStores<
  StoresFromParameters<T>
>;

/** Actions follow the trait's query list in order. An index adds and its bitwise complement removes. */
export type Transition = { everHeld: number; actions: number[] };

export type TransitionCache = {
  generation: number;
  mask: number;
  byWord: Map<number, Transition> | null;
};

/**
 * A step in the tree of resolved inline parameter lists. The list ending here holds its query. A
 * concrete relation or identifier pair takes two steps, its definition and then its target.
 */
export type InlineQueryNode = {
  next: Map<QueryParameter | Relation<Trait> | IdentifierKey, InlineQueryNode> | null;
  params: QueryParameter[] | null;
  query: QueryInstance | null;
  /** Pruning stops at the stable prefix before the first identifier key or concrete target. */
  parent: InlineQueryNode | null;
  key: QueryParameter | Relation<Trait> | IdentifierKey | null;
};
