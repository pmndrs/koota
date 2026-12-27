import type { Entity } from '../entity/types';
import type { ColumnSet } from '../storage/types';
import type { ConfigurableTrait, TraitInstance } from '../trait/types';

/**
 * The entities that hold the same table traits, packed into adjacent rows. The archetype owns
 * the rows and storage owns the columns they index. A trait stored by entity id leaves an entity
 * where it is. Archetypes form a graph in which every edge adds or removes one table trait.
 */
export type Archetype = {
  /** Its id in the space. It finds its column in the store of each of its traits. */
  id: number;
  /**
   * The table traits its entities hold, as bits with one word per mask generation. Trailing
   * empty words are dropped.
   */
  words: number[];
  /**
   * The archetype one table trait away, by the trait's edge. An edge is made the first time it
   * is taken.
   */
  edges: (Archetype | undefined)[];
  /** The table traits its entities hold, as this world's instances in the order of definition. */
  instances: TraitInstance[];
  /**
   * Whether none of those traits has a subscriber, a query that is told of changes or a tracker,
   * as of the listener revision beside it. A change to an entity of a quiet archetype has nobody
   * to tell.
   */
  quiet: boolean;
  quietAt: number;
  /** Each distinct tracking query by instance and slot, valid at the same listener revision. */
  readerSlots: number[] | null | undefined;
  /** Storage's columns for those traits. Every row here indexes each of them. */
  columns: ColumnSet;
  /** The compiled writer of new rows and the order it takes the values of its traits in. */
  writer: { instances: TraitInstance[]; write: RowWriter } | undefined;
  /**
   * Its entities in row order. The row of a dying entity stays until it is released. The first
   * archetype of a world lists the entities that hold no table trait.
   */
  entities: Entity[];
  /** The number of rows its columns have room for. They grow when the next row would not fit. */
  capacity: number;
  /**
   * One column of bits for each marked trait of the graph, in the graph's order. A bit is set
   * while the entity of its row holds the trait.
   */
  marks: Int32Array[];
  /**
   * The second level of each of those columns: one bit per word of the column, set while the
   * word has a mark. A walk reads it first and skips the stretches where nothing is marked.
   */
  markHeads: Int32Array[];
  /** How many bits each of those columns has set, so the rows a trait marks are counted already. */
  markCounts: number[];
  /** How many bits are set in all. A row move has marks to carry only when there are some. */
  markCount: number;
  /** Advances when a row is added or removed, or starts to wait for a dying entity. */
  version: number;
  /** Advances when a row leaves or the rows are put in another order, so that a kept row is wrong. */
  moves: number;
  /** Told when a row leaves or the rows are put in another order. */
  movers: (() => void)[] | undefined;
  /**
   * The sorted view whose order its rows are kept in, if one has claimed them. Rows have one
   * order, so any other sorted view of these entities keeps a list of its own.
   */
  orderedBy: object | undefined;
};

/**
 * What a table trait keeps for every archetype of a space: whether each holds it and its columns
 * there, both by archetype id. Every world of the space reads and writes the same lists, so an
 * entity alone finds its value.
 */
export type TraitTable = {
  /** Whether each archetype holds the trait. An archetype keeps its traits for good. */
  inArchetype: boolean[];
  /** The trait's store, with one column per archetype for each field. */
  store: unknown;
};

/**
 * The ids archetypes are known by and what is kept under them. Worlds whose entities carry
 * methods share one space, as they share entity ids, so a method reaches an entity's row and its
 * values without finding the world first. A world with entity ids of its own has a space of its
 * own.
 */
export type ArchetypeSpace = {
  /**
   * Every archetype by id. Id 0 is the archetype of no entity, and an entity not yet placed reads
   * as it. An id is given back when its world is destroyed.
   */
  byId: (Archetype | undefined)[];
  free: number[];
  /**
   * Where each entity is, by entity page: the id of its archetype and then its row there, two
   * numbers per entity. Both are zero for an entity without a row. Every entity page a world of
   * the space has leased has a page here, the shared empty one until a row is written.
   */
  rows: Uint32Array[];
  /**
   * The table of each table trait used in the space, by trait id. One that left the tables keeps
   * its table here, emptied, and finds it again if it comes back.
   */
  tables: Map<number, TraitTable>;
};

/** Places a row for an already matched list of table traits and advances their versions. */
export type RowWriter = (
  graph: ArchetypeGraph,
  entity: Entity,
  eid: number,
  configs: ConfigurableTrait[],
  check: PlacementCheck | undefined
) => void;

/**
 * Runs once every value has been read, so no more code of the app runs before the entity has its
 * row. It refuses the placement by throwing, which leaves nothing behind.
 */
export type PlacementCheck = (entity: Entity, configs: ConfigurableTrait[]) => void;

/** Distinct plain traits in the order they were named, and where an entity with them is placed. */
export type TraitPlacement = {
  /** The world's instance of each trait. */
  instances: TraitInstance[];
  /** The archetype that holds the table traits of the list. */
  archetype: Archetype;
  /** Other orders and lists with sparse traits use the individual trait writers. */
  write: RowWriter | undefined;
};

/** The archetypes of one world. Their ids and the row of each entity are kept in its space. */
export type ArchetypeGraph = {
  space: ArchetypeSpace;
  /** The space's archetypes by id and its rows, held here so a read skips the space. */
  byId: Archetype[];
  rows: Uint32Array[];
  /** The archetype of the entities that hold no table trait. */
  root: Archetype;
  /** The world's own archetypes, the root first. */
  nodes: Archetype[];
  byKey: Map<string, Archetype>;
  /** Advances whenever a row is added, moved or removed, or starts to wait as below. */
  revision: number;
  /**
   * A dying entity whose row waits until its queries have let go, so their hooks can still read
   * it. Nothing lists the entity by then.
   */
  leaving: Entity | undefined;
  /** The id of that entity, or -1. Matching reads it for every entity, so it is a number. */
  leavingId: number;
  /** Scratch for placing rows in an order: the row each row takes its values from. */
  placement: Uint32Array;
  /**
   * The ids of archetypes that were emptied and dropped while the world lives. An id is not used
   * again until the world gives its ids back, so what a reader keeps by archetype id never comes
   * to mean another archetype.
   */
  retired: number[];
  /** Called with each archetype when it is created. */
  created: ((archetype: Archetype) => void)[];
  /** Archetype count that triggers a fragmentation review when reached. */
  reviewNodes: number;
  /** Called once nodes reach reviewNodes so combinatorial tag splits can promote early. */
  onReview: (() => void) | undefined;
  /**
   * Called when a trait enters or leaves the tables or its columns are replaced. A trait placement
   * found before then is out of date, and would keep the old columns alive.
   */
  onLayoutChange: (() => void) | undefined;
  /**
   * The traits stored by entity id whose holders are marked row by row, because a query tests
   * for them as it walks rows. A trait's place here is the place of its column in an archetype.
   */
  marked: TraitInstance[];
};

/** What a marked trait needs to find the mark of an entity: its column and the entity's row. */
export type RowMarks = {
  slot: number;
  /** Counts the marks set and cleared on rows that stayed where they were. */
  changes: number;
  rows: Uint32Array[];
  byId: Archetype[];
};

/**
 * Source for visiting the rows of an archetype that pass a test of marks. The bind runs once per
 * archetype. The loops take a body and go through the rows between the locals start and limit:
 * words runs the body for each word that has a passing row, held in the local word, and rows
 * runs it for each passing row, held in the local row.
 */
export type MarkedRows = {
  bind: string;
  words: (body: string) => string;
  rows: (body: string) => string;
};

/**
 * What reads the rows that pass a test of marks, across a list of archetypes, without a callback:
 * how many there are, their entities written to a list, and the first of them.
 */
export type MarkReaders = {
  count(ctx: unknown, nodes: Archetype[]): number;
  append(ctx: unknown, nodes: Archetype[], out: Entity[]): number;
  forEach(ctx: unknown, nodes: Archetype[], callback: (entity: Entity, index: number) => void): void;
  first(ctx: unknown, nodes: Archetype[]): Entity | undefined;
};

/**
 * The marks a row needs to be in a walk: set for every required trait, clear for every forbidden
 * one and set for at least one of the alternatives, when there are any. Each trait is named by
 * the place of its column. A table trait among the alternatives is a mask generation and bits,
 * and an archetype that holds one passes every row for the alternatives.
 */
export type MarkTest = {
  required: number[];
  forbidden: number[];
  either: number[];
  eitherTables: number[];
};
