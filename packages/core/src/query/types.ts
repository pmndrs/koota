import type { $internal, $stable } from '../internal';
import type { DefinitionMeta } from '../meta';
import type { EntitySet } from './entity-set';
import type { Entity } from '../entity/types';
import type { Identifier, IdentifierKey, IdentifierPair } from '../identifier/types';
import type { Relation, RelationPair } from '../relation/types';
import type { ReadonlyStore, StorePage, Table } from '../storage/types';
import type { Archetype, MarkReaders, MarkTest } from '../archetype/types';
import type {
  ConfigurableTrait,
  ExtractModifierTraits,
  ExtractStore,
  IsTag,
  ReadonlyCursor,
  Stamps,
  Trait,
  TraitInput,
  TraitInstance,
  TraitRecord,
} from '../trait/types';
import type {
  EntityComparator,
  EntityView,
  OrderedView,
  SortKeySelector,
  ViewBinding,
  ViewGet,
} from '../view/types';
import type { WorldContext } from '../world/types';
import type { $modifier, $parameters, $query } from './query';
import type {
  consumeTrackingBatch,
  createTrackingReader,
  endUnreadStamps,
  markTrackingReader,
  matchesTrackingQuery,
  refreshTrackingMembership,
  refreshTrackingPair,
  refreshTrackingTarget,
} from './tracking';

/** A tracking reader returned by createAdded or createChanged. */
export type TrackingModifierFactory<Type extends 'added' | 'changed'> = {
  readonly meta?: DefinitionMeta;
  <T extends (TraitInput | RelationPair)[]>(
    ...inputs: T
  ): Modifier<ExtractModifierTraits<T>, `${Type}-${number}`>;
};

/** A tracking reader returned by createRemoved. The entity no longer has the data, so it selects none. */
export type RemovedModifierFactory = {
  readonly meta?: DefinitionMeta;
  (...traits: Trait[]): Modifier<[], `removed-${number}`>;
};

export type QueryParameter = Trait | RelationPair | Identifier | IdentifierPair | Modifier;
export type QuerySubscriber = (entity: Entity) => void;
/** Collect each subject once per mutation. Relation filters wait for their target queries. */
export type QueryInputs = {
  depth: number;
  query: QueryInstance;
  subjects: EntitySet | undefined;
  /** One flag per dense subject, set if any input was a new tracking event. */
  tracked: boolean[] | undefined;
};

/** A queued event keeps this record, so unsubscribing cancels the delivery. */
export type QuerySubscription = { callback: QuerySubscriber | undefined };

export type QuerySubscriptions = Map<QuerySubscriber, QuerySubscription> & {
  delivery: QuerySubscription | undefined;
  dependents: QuerySubscriber[] | undefined;
};
export type QueryUnsubscriber = () => void;

/** Good until entities enter, leave or move in the table. Only rows below count are occupied. */
export type ArchetypeHandle = {
  /** Identifies this archetype within the world until reset. */
  readonly id: number;
  /** Advances when rows change, including their order. Value writes leave it alone. */
  readonly revision: number;
  readonly count: number;
  /** Entity handles in the same row order as the columns. */
  readonly entities: readonly Entity[];
};

/**
 * Live view over the entities matching a query. It reflects later changes and holds no list of
 * its own. Walk it with each, count it with length, or call toArray for a list you own.
 * Deferred add, remove and destroy commands resolve matches once when each command
 * runs.
 */
export interface QueryView<T extends QueryParameter[] = QueryParameter[]> extends EntityView<T> {
  /**
   * Destroys every entity in the query with 'all', or up to count of them, respecting defer
   * scopes. Which ones a count takes is not promised. They are the cheapest to destroy, taken
   * from the end.
   */
  destroy(count: number | 'all'): void;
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
   * Returns { table, archetype, offset, globals } for each nonempty table in storage order.
   * Use the results before the next structural change or call. Wrap a loop that changes
   * membership in world.defer. The query reuses the array and its entries.
   * table.columns holds one data trait directly or a tuple of several in selection order.
   * Read(Global(T)) values are separate, in globals. Tags supply no columns or values.
   * Requires whole tables. The first call can restore and reserve table storage for the row
   * traits, invalidating other columns. If a walk or hook of the world blocks the move, the
   * call throws and the move is made when the walk or hook ends.
   * Declared sparse traits and optional columns throw. Column writes do not send change events.
   */
  tables(): readonly Readonly<TableEntry<Table<SelectedColumns<T>>, SelectedGlobals<T>>>[];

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
  readonly meta?: DefinitionMeta;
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
  targetQueryMatches: EntitySet | undefined;
};

/**
 * A tracking query as a reader of stamps. It was created at the read count born, and seen holds,
 * by entity page, the count at which it last reported each entity.
 */
export type TrackingReader = {
  born: number;
  /** The count at the last scan. Zero until the first scan. */
  last: number;
  seen: Stamps;
  /**
   * The plain query of the terms every reported entity passes, whose entities a run tests. Null
   * when the tracking terms give none, and a run then tests every entity.
   */
  candidates: QueryInstance | null;
  /**
   * The stamps of the first required trait. Every match has one here that the reader has not
   * reported, so a run after the first needs only the marked entities. Null for the general
   * matcher.
   */
  first: Stamps | null;
  /** The trait whose writes this reader discovers between runs, when there is one. */
  changed: TraitInstance | null;
  /** Its revision when the reader last checked for writes. */
  revision: number;
  /**
   * The entities to test on the next run. Each had an event that was not reported when it was
   * marked. A page has a bit for each of its 1024 ids in 32 words. A last word has a bit for each
   * of those in use, so a run passes over the rest.
   */
  marks: Uint32Array[];
  /** How many entities are marked. */
  marked: number;
  /** The stamps of the other required additions. */
  additional: Stamps[] | null;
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
  /** Set on an Added, a Changed and a Removed, which give it to their queries. */
  tracking: Tracking | null;
};

/**
 * What core calls of tracking. The modifiers carry it to their queries, so a program that creates
 * no Added, Changed or Removed bundles none of that code.
 */
export type Tracking = {
  createReader: typeof createTrackingReader;
  matches: typeof matchesTrackingQuery;
  consume: typeof consumeTrackingBatch;
  mark: typeof markTrackingReader;
  refreshMembership: typeof refreshTrackingMembership;
  refreshPair: typeof refreshTrackingPair;
  refreshTarget: typeof refreshTrackingTarget;
  endUnreadStamps: typeof endUnreadStamps;
};

/** Reads one borrowed trait value. The predicate must be pure and must not retain the value. */
export type ValuePredicate<T extends Trait = Trait> = (value: Readonly<TraitRecord<T>>) => boolean;

export type WhereModifier = Modifier<[], 'where'> & {
  inputs: readonly [Trait, ValuePredicate];
};

/** Selects the world's own value of each trait, in order. It joins no membership. */
export type GlobalModifier<T extends Trait[] = Trait[]> = Modifier<[], 'global'> & {
  inputs: readonly [...T];
  /** The Read of this term alone, created on first use. */
  read: ReadModifier | undefined;
};

/** Selects an entity's row in its table. It joins no membership. */
export type RowModifier = Modifier<[], 'row'>;

/** Selects the archetype an entity is stored in. It joins no membership. */
export type ArchetypeModifier = Modifier<[], 'archetype'>;

/** Selects the current entity for each without filtering. */
export type SelfModifier = Modifier<[], 'self'>;

/** Selects the zero-based position in this walk. */
export type IndexModifier = Modifier<[], 'index'>;

export type SelectionModifier = RowModifier | ArchetypeModifier | SelfModifier | IndexModifier;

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

/** What can be an alternative of an Or. Terms that only select data or test the world cannot. */
export type OrParameter =
  | TraitInput
  | RelationPair
  | Modifier<
      Trait[],
      'or' | 'not' | 'where' | `added-${number}` | `changed-${number}` | `removed-${number}`
    >;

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
  /** Each tracked alternative requires every one of its terms to pass. */
  tracking: TrackedTerm[][];
};

/**
 * One trait or pair a tracking modifier names, and the table of when each entity last had its
 * event. An entity passes when it holds the trait or pair and had the event after the count the
 * term is read against. Every tracking modifier compiles to these.
 */
export type TrackedTerm = {
  /** The query needs the term to pass. Otherwise it belongs to an alternative of an Or. */
  required: boolean;
  /** The trait, or for a pair the one its relation is stored in. */
  instance: TraitInstance;
  /** A target entering or leaving the pair's target query counts as the pair gained or lost. */
  pair: ResolvedRelationFilter | null;
  /** Being gained is the event of add. Being gained or written is the event of change. */
  type: 'add' | 'change';
  /** A trait shares its table with every query that reads the event. A pair has its own. */
  stamps: Stamps;
  /**
   * The term never reads from below this count. It is 0 for Added and Changed, which are offered
   * what happened before their reader existed, and the count the reader was created at for Removed.
   */
  from: number;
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
  /** The terms of every tracking modifier, those in an Or included. */
  trackedTerms: TrackedTerm[];
  /**
   * A plain query's matches when it keeps a list. A tracking query keeps pending matches
   * here for its subscribers.
   */
  entities: EntitySet;
  /** The set live views read. Plain queries share entities. Tracking queries refill this set on each run. */
  exposed: EntitySet;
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
  /** Given by the tracking modifiers of the query. Null for a plain query. */
  tracking: Tracking | null;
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
  /** Pending changes to watched trackers and relation filters, ordered from targets to sources. */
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
  /** The query requested tables, so every row trait it names must stay in the tables. */
  usesTables: boolean;
  countedAt: number;
  /** Matches entities without traits, which spawn and destroy tell it about. */
  traitless: boolean;
  /** Every term is a Global. The query matches no entities and each visits the world once. */
  ofWorld: boolean;
  viewBindings: ViewBinding[];
  /** The target shapes that read this query, one for each relation they name a target of. */
  targetShapes: TargetShape[] | null;
};

/**
 * What was last laid out for one selection of a query, with the stamps and row versions it was
 * found at.
 */
export type SelectionLayout = {
  /** Where the selected traits live: all by entity id, all in tables, or some of each. */
  storage: 'sparse' | 'table' | 'mixed';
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
  /**
   * The table entries last handed out, kept so a call allocates nothing while tables stay put.
   * A selection has them once it was checked to be whole tables.
   */
  tables: TableCache | null;
  /** The tables a kernel inside another walk goes through, and the graph revision they are of. */
  whole: Table[] | undefined;
  wholeAt: number;
  /** The membership stamp the last each walk of traits stored by entity id found. */
  walkedAt: number;
};

/**
 * World values in selection order. Required tags and excluded traits only check membership,
 * so they have no slot in globals.
 */
export type ColumnGlobals = {
  writable: boolean;
  terms: { instance: TraitInstance; at: number; absent: boolean }[];
};

/** Different selections can share an archetype while their columns, offsets and globals differ. */
type TableEntry<T extends Table, G extends readonly unknown[]> = {
  table: T;
  archetype: ArchetypeHandle;
  /** The number of rows in earlier tables of this result. */
  offset: number;
  /** The world values read once for the whole selection. */
  globals: Readonly<G>;
};

/** The query updates the cached table and its context in place. */
type MutableTable = { -readonly [K in keyof Table]: Table[K] };
export type CachedTableEntry = TableEntry<MutableTable, unknown[]>;

/**
 * The tables a selection hands out. Entries are kept by archetype id, and the list of those whose
 * table holds entities is of the graph revision given. The world values are read into one list.
 */
export type TableCache = {
  revision: number;
  entries: CachedTableEntry[];
  byId: (CachedTableEntry | undefined)[];
  globals: ColumnGlobals | null;
  values: unknown[];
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

export type QueryLayoutCache = { version: number; pages: QueryLayout | null };

/** Only row traits have backing stores. */
type StoreArguments<T extends QueryParameter[], Read extends boolean = false> = T extends [
  infer First,
  ...infer Rest,
]
  ? [
      ...(First extends Trait
        ? IsTag<First> extends true
          ? []
          : [StorePage<Read extends true ? ReadonlyStore<ExtractStore<First>> : ExtractStore<First>>]
        : First extends ReadModifier<infer R extends ReadTerm[]>
          ? StoreArguments<R, true>
          : First extends GlobalModifier
            ? []
            : First extends Modifier
              ? IsNotModifier<First> extends true
                ? []
                : StoreArguments<UnwrapModifierData<First>, Read>
              : []),
      ...(Rest extends QueryParameter[] ? StoreArguments<Rest, Read> : []),
    ]
  : number extends T['length']
    ? StorePage<unknown[][] | Record<string, unknown[][]>>[]
    : [];

/** A term that can be a tag can contribute either zero or one value. */
type WorldRecord<T> = T extends Trait ? (IsTag<T> extends true ? [] : [ReadonlyCursor<T>]) : never;

type WorldRecords<T extends Trait[]> = T extends [
  infer First extends Trait,
  ...infer Rest extends Trait[],
]
  ? [...WorldRecord<First>, ...WorldRecords<Rest>]
  : number extends T['length']
    ? unknown[]
    : [];

export type PageStores<T extends unknown[]> = { [K in keyof T]: StorePage<T[K]> };

/**
 * The columns tables hands out for a trait, for typing a helper they are passed
 * to. A factory trait has one column of its values. Any other has a column per field.
 */
export type Columns<T extends Trait> = StorePage<ExtractStore<T>>;

/**
 * The columns a read term hands out for a trait, which cannot be written. A trait's columns are
 * assignable to it, so a helper that only reads takes either.
 */
export type ReadonlyColumns<T extends Trait> = StorePage<ReadonlyStore<ExtractStore<T>>>;

export type PageStoresFromParameters<T extends QueryParameter[]> = StoreArguments<T>;

/** Unwrap each possible projection separately. A tag can leave just one column group. */
type SelectedColumns<
  T extends QueryParameter[],
  C extends unknown[] = PageStoresFromParameters<T>,
> = number extends C['length'] ? unknown : C extends [infer Only] ? Only : Readonly<C>;

type SelectedGlobals<T extends QueryParameter[]> = T extends [
  infer First,
  ...infer Rest extends QueryParameter[],
]
  ? [
      ...(First extends ReadModifier<infer R extends ReadTerm[]>
        ? SelectedGlobals<R>
        : First extends GlobalModifier<infer G extends Trait[]>
          ? WorldRecords<G>
          : []),
      ...SelectedGlobals<Rest>,
    ]
  : number extends T['length']
    ? unknown[]
    : [];

/**
 * A step in the tree of resolved inline parameter lists. The list ending here holds its query.
 * An identifier pair takes two steps, its definition and then its key. A relation pair that names
 * a target takes one, its relation, and the target follows the terms. A query the Vite plugin
 * compiled is found by its terms and then its target.
 */
export type InlineQueryNode = {
  next: Map<InlineQueryKey, InlineQueryNode> | null;
  params: QueryParameter[] | null;
  query: QueryInstance | null;
  /** Pruning stops at the stable prefix before the first identifier key or concrete target. */
  parent: InlineQueryNode | null;
  key: InlineQueryKey | null;
  /**
   * The target shape the terms stand for, whatever the target is, and where the pair that names
   * the target sits in them.
   */
  shape: TargetShape | null;
  pairIndex: number;
};

/**
 * What a place in the code that names a target keeps of its last run: the shape and the binding
 * of the world and the system that ran it. The world is known by the root of its inline queries,
 * which a reset and a destroy replace. Another world or system finds its own and takes the
 * place, so a site holds on to the last world that ran it.
 */
export type TargetSite = {
  root: InlineQueryNode | null;
  system: ViewBinding['system'];
  shape: TargetShape | null;
  binding: ViewBinding | null;
};

/**
 * What the queries that name one target of a relation share, whatever the target. How they are
 * read is told in target-sources. A shape is the scope of its views. Their sequence is a plain
 * list, so it has no nodes.
 */
export type TargetShape = {
  isTracking: false;
  viewBindings: ViewBinding[];
  filters: null;
  masks: number[];
  nodes: null;
  rowFilter: null;
  /** The same terms with any target. */
  query: QueryInstance;
  /** The relation whose lists of sources the views read. */
  relation: TraitInstance;
  /**
   * Whether each archetype is one of the query's, by archetype id. The flags are for the list
   * of archetypes the query had when they were made, as far into it and into the world's list
   * as the two numbers say.
   */
  members: Uint8Array;
  flaggedFrom: readonly unknown[] | null;
  flagged: number;
  seen: number;
  /**
   * The archetype of a source says whether it passes the query, which is so when the query
   * tests no trait stored by entity id but the relation.
   */
  byArchetype: boolean;
  /**
   * The archetypes that are not the query's. While none of them has an entity of the relation,
   * every source passes.
   */
  outside: Archetype[];
  /**
   * Whether no archetype outside the query has an entity of the relation, as of the stamp. The
   * stamp is the relation's count of mark changes plus the count of row changes, so it moves
   * whenever a mark count changes.
   */
  every: boolean;
  everyAt: number;
  /**
   * The subscribers of each target, by the page and offset of its id, and how many targets have
   * any. They hear from the write itself. One that changes a trait changes the shape's query,
   * and one that changes a pair notes the target it took and the one it gave.
   */
  subscriptions: ((TargetSubscriptions | undefined)[] | undefined)[] | null;
  subscribed: number;
};

/** The subscribers of the query of one target, which go when the target is destroyed. */
export type TargetSubscriptions = {
  target: Entity;
  add: QuerySubscriptions | null;
  remove: QuerySubscriptions | null;
};

export type InlineQueryKey =
  QueryParameter | Relation<Trait>[typeof $internal] | IdentifierKey | TargetTerms;

/** The terms of a query in the source of the app, for the relation target given. */
export type TargetTerms = (target: Entity) => QueryParameter[];
