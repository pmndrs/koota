import type { $stable } from '../internal';
import type { SparseSet } from '@koota/collections';
import type { Entity } from '../entity/types';
import type { Identifier, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { Relation, RelationPair } from '../relation/types';
import type { createLocatedAccessors } from '../storage/accessors';
import type { ReadonlyStore } from '../storage/types';
import type { Archetype, MarkReaders, MarkTest, RowGroup } from '../archetype/types';
import type {
  ConfigurableTrait,
  ExtractStore,
  IsTag,
  Stamps,
  Trait,
  TraitInput,
  TraitInstance,
  TraitRecord,
} from '../trait/types';
import type {
  EntityComparator,
  EntitySource,
  EntityView,
  OrderedView,
  SortKeySelector,
  ViewBinding,
  ViewGet,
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

/** Borrowed until world.defer returns. Only rows below count are occupied. */
export type Table = {
  /** Identifies this table within the world until reset. Zero denotes a temporary table. */
  readonly id: number;
  /** Advances when rows change, including their order. Value writes leave it alone. */
  readonly revision: number;
  readonly count: number;
  /** Number of rows in earlier tables in this result. */
  readonly offset: number;
  /** Entity handles in the same row order as the columns. */
  readonly entities: readonly Entity[];
  /** Queues destruction of up to count entities from the end of this table. */
  destroy(this: void, count: number): void;
  /** Queues destruction of every entity in this table. */
  destroyAll(this: void): void;
};

/**
 * Live view over the entities matching a query. It reflects later changes and holds no list of
 * its own. Walk it with each, count it with length, or call toArray for a list you own.
 * Deferred add, remove and destroyAll commands resolve matches once when each command runs.
 */
export interface QueryView<T extends QueryParameter[] = QueryParameter[]> extends EntityView<T> {
  /** Destroys the entities in the query, respecting defer scopes. */
  destroyAll(): void;
  /**
   * Adds the traits to every entity in the query, respecting defer scopes. A value is given to
   * each entity that gains its trait, and an entity that already holds the trait keeps its own.
   */
  add(...traits: ConfigurableTrait[]): void;
  /** Removes the traits from every entity in the query, respecting defer scopes. */
  remove(...traits: (Trait | RelationPair | Identifier | IdentifierPair)[]): void;
  /**
   * Finds an entity in the query and hands over what each hands its callback for the selected
   * traits, such as a neighbor found during a walk. One trait comes alone and several as a list
   * in selection order. A cursor writes in place and stands for the entity until the next get on
   * this view or the next add, remove or destroy in the world. An assignment that changes a
   * field of a watched trait is told at once, as set tells it. Assign a tuple field whole to
   * write it. The entity must be in the query and hold the selected traits, which development
   * builds check. Select data traits to use a view that projects a relation target or a world
   * trait.
   */
  readonly get: ViewGet<T>;
  /**
   * Walks the query row by row. The callback is handed the columns of each selected trait and
   * the row, which indexes them all. Read(Global(T)) supplies one world value for the walk.
   * The query must require each selected column. A column declared sparse can only be
   * selected with others that are. Column writes do not send change events.
   */
  eachRow(callback: (...args: [...PageStoresFromParameters<T>, row: number]) => void): this;

  /**
   * Borrows nonempty tables in storage order until the enclosing world.defer returns.
   * Each tuple holds the selected columns and Read(Global(T)) values, then the table.
   * Requires whole tables and keeps the query's row traits in table storage. Declared
   * sparse traits and optional columns throw. Column writes do not send change events.
   */
  tables(): readonly (readonly [...PageStoresFromParameters<T>, table: Table])[];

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
  seen: Float64Array[];
  /**
   * The plain query of the terms every reported entity passes, whose entities a run tests. Null
   * when the tracking terms give none, and a run then tests every entity.
   */
  candidates: QueryInstance | null;
  /** The one page table of stamps that decides a candidate, when nothing else has to be tested. */
  only: Float64Array[] | null;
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

/** Nested Or traits project in place. Other branches only filter. */
type ExtractTraitsFromOrParams<T extends OrParameter[]> = T extends [
  infer First,
  ...infer Rest extends OrParameter[],
]
  ? [
      ...(First extends Trait ? [First] : First extends Modifier<infer Traits, 'or'> ? Traits : []),
      ...ExtractTraitsFromOrParams<Rest>,
    ]
  : [];

/** One Or parameter. At least one of its alternatives must match. */
export type OrGroup = {
  /** Positive traits and single negated traits, by mask generation. */
  masks: number[];
  pairs: ResolvedRelationFilter[];
  values: ValueFilter[];
  /** Each branch requires every listed trait and pair to be absent. */
  not: { masks: number[]; pairs: ResolvedRelationFilter[] }[];
  /** Each tracked alternative requires every one of its traits and pairs to have the event. */
  tracking: TrackingGroup[][];
};

/** The traits or pairs one tracking modifier watches, which must all have the event. */
export type TrackingGroup = {
  /** A required tracker or part of an Or branch. */
  logic: 'and' | 'or';
  /** The type of tracking event */
  type: 'add' | 'change';
  /** The id of the tracking modifier, by which a query tells its groups apart. */
  id: number;
  /** The traits the group tracks, as bits by mask generation. */
  bitmasks: (number | undefined)[];
  /**
   * A group tracks traits or relation pairs, never both. A pair group lists its pairs here and
   * has no trait bits.
   */
  pairs: ResolvedRelationFilter[] | null;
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
    /** The value tests an entity must pass, and those that each satisfy the query's Or term. */
    requiredValues: ValueFilter[] | null;
    /** Every group outside the static mask table must match. */
    orGroups: OrGroup[];
    /** Static alternatives can keep an entity in the next tracking batch. */
    keepStaticMatches: boolean;
    /** Rechecks a written entity when one value test and the mask table are the whole query. */
    reconcileWrite: ((entity: Entity) => void) | null;
  } | null;
  /** What a tracking query remembers as a reader of stamps. Null for a plain query. */
  reader: TrackingReader | null;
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
  /** What a stamp starts from, set when the query finds its source again. */
  stampBase: number;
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
  /** The query has borrowed tables and needs its row traits to stay in tables. */
  usesTables: boolean;
  /** Shared by selections until the scope borrowing the temporary table closes. */
  temporary: { entities: Entity[]; columns: GatheredColumns } | null;
  /** The walk count at which storage is next reviewed on what the query's walks have shown. */
  reviewWalks: number;
  countedAt: number;
  /** Matches entities without traits, which spawn and destroy tell it about. */
  traitless: boolean;
  viewBindings: ViewBinding[];
};

/**
 * What was last laid out for one selection of a query, with the stamps and row versions it was
 * found at, and the walks compiled for it.
 */
export type SelectionLayout = {
  /** Where the selected traits live: all by entity id, all in tables, or some of each. */
  storage: 'sparse' | 'table' | 'mixed';
  /**
   * Some selected traits are kept by entity id for good, by declaration or as states of a
   * machine, and some are not. Their columns share no row, wherever the others are now.
   */
  apart: boolean;
  /** The query requires every selected trait, so each entity it takes holds them all. */
  required: boolean;
  /** World values are independent of the storage and rows of the selected columns. */
  globals: ColumnGlobals | null;
  /**
   * The same of a query whose entities are rows of its archetypes, so the selection can be
   * walked row by row. A table trait is read from its column in the row's archetype and a trait
   * stored by entity id from the row's entity.
   */
  packed: boolean;
  /** The graph revision the runs of rows are of. */
  rows: number;
  /** The runs of rows the selection is walked as, and how many rows that is. */
  runs: number[] | null;
  count: number;
  /** The list the runs are written into, kept so that writing them again allocates nothing. */
  runBuffer: number[];
  /**
   * The query's entities as a list, for a selection that cannot be walked as rows, with the
   * stamp it was gathered at. A new list is gathered when the stamp moves, so a walk that still
   * reads the old one is left alone.
   */
  list: Entity[] | null;
  listedAt: number;
  /** The columns borrowed by eachRow and tables, by archetype id. */
  stores: (unknown[] | undefined)[];
  /**
   * The rows of a query that is not walked where its rows lie, grouped by archetype, with the
   * stamp and the graph revision they were gathered at.
   */
  rowGroups: RowGroup[] | null;
  rowGroupsAt: number;
  rowGroupsRows: number;
  /** Overlapping reads of world values need separate snapshots. */
  tables: TableCache[] | null;
  tableDepth: number;
  /** Compiled walks over individual rows, gathered groups and sorted lists. */
  rowWalk: RowWalk | null;
  groupWalk: GroupWalk | null;
  listWalk: ListWalk | null;
  /** The membership stamp the last each walk of traits stored by entity id found. */
  walkedAt: number;
  /** The compiled walks of eachRow over traits stored by entity id. */
  idWalks: IdWalks | null;
  /**
   * What reads and writes a row of the columns made for a gathered walk, by selected trait.
   * Made the first time the selection is walked that way.
   */
  scratch: (ReturnType<typeof createLocatedAccessors> | undefined)[] | null;
};

export type RowCallback = (...args: any[]) => void;
/** A world tag gates the walk without taking an argument. Nested walks borrow separate records. */
export type ColumnGlobals = {
  writable: boolean;
  terms: { instance: TraitInstance; at: number }[];
  buffers: unknown[][];
};

export type ColumnWalk<R, S = unknown[]> = (
  ctx: WorldContext,
  callback: RowCallback,
  rows: R,
  stores: S,
  globals: unknown[] | null
) => void;

export type GatheredColumns = Map<
  TraitInstance,
  { page: unknown; writable: boolean; writeBack(): void }
>;
export type TableEntry = [...any[], Table];
export type TableCache = {
  revision: number;
  entries: TableEntry[];
  byId: (TableEntry | undefined)[];
  values: unknown[];
  release: () => void;
};

export type RowWalk = ColumnWalk<number[]>;
export type ListWalk = ColumnWalk<EntitySource>;
export type GroupWalk = ColumnWalk<RowGroup[]>;
/** Walks of traits stored by entity id, by page, by archetype row and in sorted order. */
export type IdWalks = {
  byPage: ColumnWalk<QueryLayoutCache, undefined>;
  byRow: ColumnWalk<number[], undefined>;
  byList: ColumnWalk<EntitySource, undefined>;
};

export type EventType = 'add' | 'remove' | 'change';

export type ModifierInput = TraitInput | RelationPair | Modifier;

/** Modifiers shared by every call with the same inputs, listed under their first input. */
export type ModifierCache = WeakMap<object, Modifier[]>;

export type QueryLayout = {
  pageCount: number;
  pageIds: Uint32Array;
  pageStarts: Uint32Array;
  pageCounts: Uint16Array;
  /** The first slot of a page whose ids follow one another in the list, and -1 for any other. */
  pageFirsts: Int32Array;
  offsets: Uint16Array;
  entities: readonly Entity[];
};

export type QueryLayoutCache = QueryLayout & { version: number };

export type StoresFromParameters<T extends QueryParameter[]> = StoreArguments<T, false>;

type StoreArgument<S, Pages extends boolean> = Pages extends true ? StorePage<S> : S;

/** Column walks interleave world values with pages. Only row traits have backing stores. */
type StoreArguments<
  T extends QueryParameter[],
  Pages extends boolean,
  Read extends boolean = false,
> = T extends [infer First, ...infer Rest]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends true
          ? []
          : [
              StoreArgument<
                Read extends true ? ReadonlyStore<ExtractStore<First>> : ExtractStore<First>,
                Pages
              >,
            ]
        : First extends ReadModifier<infer R extends ReadTerm[]>
          ? StoreArguments<R, Pages, true>
          : First extends GlobalModifier<infer G>
            ? [Pages, Read, IsTag<G>] extends [true, true, false]
              ? [Readonly<TraitRecord<G>>]
              : []
            : First extends Modifier
              ? IsNotModifier<First> extends true
                ? []
                : StoreArguments<UnwrapModifierData<First>, Pages, Read>
              : []),
      ...(Rest extends QueryParameter[] ? StoreArguments<Rest, Pages, Read> : []),
    ]
  : number extends T['length']
    ? StoreArgument<unknown[][] | Record<string, unknown[][]>, Pages>[]
    : [];

/** The columns eachRow and tables hand out for one trait. */
type StorePage<S> = S extends readonly unknown[]
  ? S[number]
  : { [P in keyof S]: S[P] extends readonly unknown[] ? S[P][number] : never };

export type PageStores<T extends unknown[]> = { [K in keyof T]: StorePage<T[K]> };

/**
 * The columns eachRow and tables hand out for a trait, for typing a helper they are passed
 * to. A factory trait has one column of its values. Any other has a column per field.
 */
export type Columns<T extends Trait> = StorePage<ExtractStore<T>>;

/**
 * The columns a read term hands out for a trait, which cannot be written. A trait's columns are
 * assignable to it, so a helper that only reads takes either.
 */
export type ReadonlyColumns<T extends Trait> = StorePage<ReadonlyStore<ExtractStore<T>>>;

export type PageStoresFromParameters<T extends QueryParameter[]> = StoreArguments<T, true>;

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
