import type { $stable } from '../internal';
import type { SparseSet } from '@koota/collections';
import type { Entity } from '../entity/types';
import type { Identifier, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { Relation, RelationPair } from '../relation/types';
import type { Archetype, MarkReaders, MarkTest } from '../archetype/types';
import type {
  ExtractStore,
  IsTag,
  Stamps,
  Trait,
  TraitInput,
  TraitInstance,
  RemnantLog,
} from '../trait/types';
import type {
  EntityComparator,
  EntityView,
  OrderedView,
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
 * Live view over the entities matching a query. It reflects later changes and holds no list of
 * its own. Walk it with each, count it with length, or call toArray for a list you own.
 */
export interface QueryView<T extends QueryParameter[] = QueryParameter[]> extends EntityView<T> {
  /** Native columns and their row offsets, in projection order. */
  getPages(): readonly QueryPage<T>[];
  /** The query's entities as runs of consecutive rows, each with the columns of those rows. */
  runs(): readonly QueryRun<T>[];
  /**
   * Walks the query row by row. The callback is handed the columns of each selected trait and
   * the row, which indexes them all. Writes to a column tell no one.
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
  /**
   * The stamps of a pair a tracking modifier names. A target entering or leaving the pair's
   * target query counts as the pair being gained or lost. Null for any other pair.
   */
  stamps: Stamps | null;
};

/**
 * A tracking query as a reader of stamps. It was created at the read count born, and seen holds,
 * by entity page, the count at which it last reported each entity.
 */
export type TrackingReader = {
  born: number;
  /** The count of its last run. Zero before the first. */
  last: number;
  /**
   * The count of the last run whose batch the reader is done with: walked to the end, or replaced
   * by a later run. A remnant the reader reported is let go once it is done with it.
   */
  done: number;
  /**
   * For a batch with remnant values that is still being read, the row revision it was read at. The
   * reader is done with it once rows change. -1 once its walk has ended.
   */
  readAt: number;
  seen: Float64Array[];
  /**
   * The plain query of the terms every reported entity passes, whose entities a run tests. Null
   * when the tracking terms give none, and a run then tests every entity.
   */
  candidates: QueryInstance | null;
  /** The one page table of stamps that decides a candidate, when nothing else has to be tested. */
  only: Float64Array[] | null;
  /**
   * For a reader that requires a remnant, the remnant's log, which lists every entity that holds it
   * and has not let it go. A run tests those entities alone.
   */
  log: RemnantLog | null;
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

/** The traits one tracking modifier watches, which must all match or any of which may. */
export type TrackingGroup = {
  /** Whether all traits must match (and) or any trait can match (or) */
  logic: 'and' | 'or';
  /** The type of tracking event */
  type: EventType;
  /** The id of the tracking modifier, by which a query tells its groups apart. */
  id: number;
  /** The traits the group tracks, as bits by mask generation. */
  bitmasks: (number | undefined)[];
  /**
   * A group tracks traits or relation pairs, never both. A pair group lists its pairs here and
   * has no trait bits.
   */
  pairs: ResolvedRelationFilter[] | null;
  /**
   * Whether the group stands for a Removed term through the remnants of its traits. It tracks the
   * remnants being gained and offers no history from before its reader existed.
   */
  remnant: boolean;
};

export type QueryInstance<T extends QueryParameter[] = QueryParameter[]> = {
  version: number;
  ctx: WorldContext;
  parameters: T;
  /** The candidate entity must own the key in every identifier term. */
  identifierFilters: IdentifierPair[] | undefined;
  hash: QueryHash;
  queryId: number;
  /** Every trait instance the query joins, deduplicated when registering its list slots. */
  traitInstances: TraitInstance[];
  /** Four entries per mask generation the query reads: generation id, required, forbidden and or bits. */
  masks: number[];
  /** Unified tracking groups with explicit AND/OR logic */
  trackingGroups: TrackingGroup[];
  /**
   * The entities of a query that keeps a list. A tracking query accumulates its next batch here.
   * Empty for a query that keeps none.
   */
  entities: SparseSet;
  /** The set results read. Aliases entities for plain queries, swaps with it for tracking ones. */
  exposed: SparseSet;
  /** Callback walks in progress over the results. A nested run keeps the exposed batch while it is nonzero. */
  iterating: number;
  /** Active readers of the exposed array. A removal detaches it while nonzero. */
  readers: number;
  isTracking: boolean;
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
  /** What a tracking query remembers as a reader of stamps. Null for a plain query. */
  reader: TrackingReader | null;
  /** The remnants the query's Removed terms read, whose entries its runs let go. Null for none. */
  remnants: TraitInstance[] | null;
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
  /**
   * The query keeps a list of its entities. One with a tracking, relation or key term does,
   * since more than the traits an entity holds decides it. Every other query keeps none. Its
   * entities are found where they are stored each time they are read.
   */
  listed: boolean;
  /**
   * The archetypes that pass the query's terms on table traits, for a query without a list.
   * Every match is one of their rows. Null for a query that keeps a list.
   */
  nodes: Archetype[] | null;
  /**
   * The query's terms on table traits, laid out like masks. An archetype is tested against them
   * as a whole.
   */
  rowMasks: number[];
  /**
   * The marks a row must have, must lack and must have one of to match, for a query with rows
   * that also tests traits stored by entity id. Every reader takes the rows that pass. Null when
   * the rows are all matches.
   */
  rowFilter: MarkTest | null;
  /** The count, list and first entity of the rows that pass the test, compiled when first read. */
  rowReaders: MarkReaders | null;
  /**
   * The traits stored by entity id the query tests. Their membership counts are part of the
   * stamp that tells when the query's entities may have changed.
   */
  sparseTerms: TraitInstance[];
  /**
   * A subscriber follows the query, so it has joined the query lists of its traits and every
   * change to one of them tells it which entities entered or left. Its version then advances
   * with those events. Unwatched, it advances when a reader finds the entities changed.
   */
  watched: boolean;
  /** Set when the world drops the query, so whoever still holds it can tell. */
  dropped: boolean;
  /** The move and the destroy that last reached the query, so each reaches it once. */
  seenAt: number;
  exitedAt: number;
  /** The stamp the version of a query without a list or a hook was last moved at. */
  stamp: number;
  /**
   * The query's entities as a kept sequence, for for...of and other readers that want one. It is
   * a view that owns its list and is made the first time one of them asks.
   */
  sequence: OrderedView<any> | null;
  /**
   * The number of entities last counted, and what it was counted at: the graph revision for rows
   * that are all matches, the stamp for marked rows.
   */
  counted: number;
  /** How many walks of rows the query has served, for the review of a trait's storage. */
  walks: number;
  countedAt: number;
  /** Matches entities without traits, which spawn and destroy tell it about. */
  traitless: boolean;
  viewBindings: ViewBinding[];
};

/**
 * What was last laid out for one selection of a query, with the stamp and row versions it was
 * found at. Runs serve walks and pages serve getPages.
 */
export type SelectionLayout = {
  /** Where the selected traits live: all by entity id, all in tables, or some of each. */
  storage: 'sparse' | 'table' | 'mixed';
  /**
   * The query requires every selected trait, so each row it lets through holds them all and the
   * selection can be walked row by row. A table trait is read from its column in the row's
   * archetype and a trait stored by entity id from the row's entity.
   */
  packed: boolean;
  /** The graph revision the runs of rows are of. */
  rows: number;
  /** The runs of rows the selection is walked as, and how many rows that is. */
  runs: number[] | null;
  count: number;
  /** The list the runs are written into, kept so that writing them again allocates nothing. */
  runBuffer: number[];
  /** Built when asked for and built again when the stamp they were made at has moved. */
  pages: QueryPage<any>[] | null;
  pagesAt: number;
  /** The graph revision that pages gathered entity by entity are of, since those follow rows. */
  gatheredRows: number;
  /**
   * The query's entities as a list, for a selection that cannot be walked as rows, with the
   * stamp it was gathered at. A new list is gathered when the stamp moves, so a walk that still
   * reads the old one is left alone.
   */
  list: Entity[] | null;
  listedAt: number;
  /** The columns of each archetype, by archetype id. They outlive a refresh. */
  stores: (QueryPage<any>['stores'] | undefined)[];
  /** The sparse layout the pages were cut from. */
  source: QueryLayoutCache | null;
  /**
   * The runs last handed out, with the stamp they were made at. Runs gathered entity by entity
   * also follow where rows are, so they keep the graph revision, which is -1 for any other.
   */
  runList: QueryRun<any>[] | null;
  runListAt: number;
  runListRows: number;
  /** The compiled walks of eachRow, over the runs of the query's archetypes and over gathered runs. */
  rowWalk: RowWalk | null;
  runWalk: RunWalk | null;
  /**
   * The compiled walk of eachRow over traits stored by entity id, with the columns of each page
   * of the sparse layout they were read for. A page whose ids follow one another has its first
   * row in idFirsts and any other has -1 there.
   */
  /** The membership stamp the last each walk of traits stored by entity id found. */
  walkedAt: number;
  idWalk: IdWalk | null;
  idStores: unknown[][] | null;
  idFirsts: Int32Array | null;
  idStoresOf: QueryLayoutCache | null;
};

export type RowCallback = (...args: any[]) => void;
export type RowWalk = (
  ctx: WorldContext,
  callback: RowCallback,
  runs: number[],
  stores: unknown[]
) => void;
export type IdWalk = (
  ctx: WorldContext,
  callback: RowCallback,
  sparse: QueryLayoutCache,
  layout: SelectionLayout
) => void;
export type RunWalk = (callback: RowCallback, runs: QueryRun<any>[]) => void;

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

/**
 * Direct column views whose capacity is internal and may grow in place. Use indices to visit
 * entities and access only traits they hold or retain. Do not resize or replace columns.
 */
export type QueryPage<T extends QueryParameter[] = QueryParameter[]> = {
  readonly index: number;
  /** The number of entities on the page. Loop to this, the entity list may be longer. */
  readonly count: number;
  readonly stores: PageStoresFromParameters<T>;
  /** indices[s][i] is the row of entities[i] in stores[s], for i below count. */
  readonly indices: StoreOffsets<PageStoresFromParameters<T>>;
  /** When defined, entities[i] is at row start + i in every store and the indices are not needed. */
  readonly start: number | undefined;
  /** Borrowed. A page of table rows hands out the table's own list. */
  readonly entities: readonly Entity[];
};

/**
 * A stretch of consecutive rows and the columns they are in. Every column is read at the same
 * row, from start up to end, and the entity of a row is entities[row].
 */
export type QueryRun<T extends QueryParameter[] = QueryParameter[]> = {
  readonly columns: PageStoresFromParameters<T>;
  readonly start: number;
  readonly end: number;
  /** Borrowed, and it holds more than the run. Read it only at the rows of the run. */
  readonly entities: readonly Entity[];
};

type StoreOffsets<S extends readonly unknown[]> = { [K in keyof S]: Uint16Array | Uint32Array };

export type StoresFromParameters<T extends QueryParameter[]> = T extends [infer First, ...infer Rest]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends true
          ? []
          : [ExtractStore<First>]
        : First extends Modifier
          ? IsNotModifier<First> extends true
            ? []
            : First extends Modifier
              ? IsNotModifier<First> extends true
                ? []
                : RowTraitsFromParameters<UnwrapModifierData<First>>
              : []),
      ...(Rest extends QueryParameter[] ? RowTraitsFromParameters<Rest> : []),
    ]
  : number extends T['length']
    ? (unknown[][] | Record<string, unknown[][]>)[]
    : [];

type StorePage<S> = S extends unknown[][]
  ? S[number]
  : { [P in keyof S]: S[P] extends unknown[] ? S[P][number] : never };

export type PageStores<T extends unknown[]> = { [K in keyof T]: StorePage<T[K]> };

export type PageStoresFromParameters<T extends QueryParameter[]> = PageStores<
  StoresFromParameters<T>
>;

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
