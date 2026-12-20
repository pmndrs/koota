import type { Entity } from '../entity/types';
import type { Identifier } from '../identifier/types';
import type { TrackingModifierFactory } from '../query/types';
import type { Relation } from '../relation/types';
import type { Trait } from '../trait/types';

/**
 * The definitions a saved world is made of, each under the name the save knows it by. A name is
 * the app's to choose and outlives the process, so a definition can move or be renamed in code
 * and still find its data.
 */
export type SaveDefinitions = Record<
  string,
  Trait | Relation<Trait> | Identifier | TrackingModifierFactory<'added' | 'changed'>
>;

/** What a save keeps of one trait of the world. */
export type SavedTrait = {
  name: string;
  /** The storage the world had chosen for it and what its next choice reads. */
  storage: 'table' | 'sparse';
  removes: number;
  reviewAt: number;
  removesWindow: number;
};

/**
 * What a table holds of one trait. A trait of fields is kept as the column of each field in row
 * order, where a tuple takes as many places as it has elements. Any other trait that keeps
 * records is kept as its records in row order, and a trait that keeps none as null.
 */
export type SavedColumns = unknown[] | { [field: string]: unknown[] } | null;

/** One table: its traits as places in the trait list, its entities in row order and their values. */
export type SavedTable = {
  traits: number[];
  entities: Entity[];
  values: SavedColumns[];
};

/** A trait kept by entity id: its holders and their records. */
export type SavedSparse = {
  trait: number;
  entities: Entity[];
  values: unknown[] | null;
};

/** The pairs of one relation. Targets keep the order of each source, sources the order of each target. */
export type SavedRelation = {
  trait: number;
  sources: Entity[];
  targets: Entity[][];
  values: (unknown[] | null)[];
  /** Each target followed by its sources in order. */
  buckets: Entity[][];
};

/** The keys of one identifier. Owners that share a key keep their order. */
export type SavedIdentifier = {
  trait: number;
  entities: Entity[];
  keys: (string | number)[];
  /** For each shared key, its scope or null, the key, then its owners in order. */
  shared: [scope: Entity | null, key: string | number, ...owners: Entity[]][];
};

/** The order each owner of an ordered trait gave the sources of its relation. */
export type SavedOrder = {
  trait: number;
  entities: Entity[];
  orders: Entity[][];
};

/** A table of stamps by entity page, with null for a page nothing was recorded in. */
export type SavedPages = (number[] | null)[];

/** A query term by the names of its definitions. */
export type SavedTerm =
  | { t: string }
  | { r: string; to: Entity | '*' }
  | { k: string; key: string | number }
  | { m: string; of: SavedTerm[] };

/** What the world's tracking queries have yet to report. */
export type SavedTracking = {
  /** The world's read count, which every stamp is a value of. */
  reads: number;
  stamps: { trait: number; added: SavedPages | null; changed: SavedPages | null }[];
  readers: {
    terms: SavedTerm[];
    born: number;
    last: number;
    seen: SavedPages;
    /** The stamps of each tracked pair, by tracking term. */
    pairs: SavedPages[][];
    touched: { ids: number[]; count: number; cap: number } | null;
  }[];
};

/**
 * Everything a world holds, as plain data. Apart from the records of the app's own traits it is
 * numbers, strings, arrays and plain objects, so JSON and structured clone both carry it. It
 * names definitions and keeps entity handles as they were, so it loads into another process that
 * has the same definitions under the same names.
 */
export type SavedWorld = {
  version: 1;
  traits: SavedTrait[];
  /** Every handle of the index: the live entities, then the next handle of each freed id. */
  handles: Entity[];
  alive: number;
  pages: number[];
  /** The generation of every id of each page, whether or not the id was ever handed out. */
  generations: number[][];
  /**
   * The pages the world would lease next: the free pages in the order of their list, the
   * generations of each and how many pages there were. A world that shares its pages shares these.
   */
  freePages: number[];
  freeGenerations: number[][];
  pageCount: number;
  worldEntity: Entity;
  /** The tables in the order the world made them, the table of no trait first. */
  tables: SavedTable[];
  sparse: SavedSparse[];
  relations: SavedRelation[];
  identifiers: SavedIdentifier[];
  orders: SavedOrder[];
  tracking: SavedTracking;
  /** What the next storage choices read: the rounds of the systems and the reviews that wait. */
  round: number;
  systemRounds: number[];
  reviewNodes: number;
  /** Each waiting review as the place of its trait, or -1 for the review of the tables. */
  waiting: number[];
};
