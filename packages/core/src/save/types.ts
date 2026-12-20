import type { Entity } from '../entity/types';
import type { QueryParameter } from '../query/types';
import type { Relation } from '../relation/types';
import type { Column } from '../storage/types';
import type { Trait } from '../trait/types';

/**
 * Which traits a save holds. By default it holds every trait. The app names the traits to leave
 * out, or the only ones to save, but not both. A trait left out is the app's to add and remove:
 * a load leaves it on the entities that hold it by then.
 */
export type SaveOptions = {
  exclude?: (Trait | Relation<Trait>)[];
  include?: (Trait | Relation<Trait>)[];
};

/** What a save keeps of one trait of the world. */
export type SavedTrait = {
  trait: Trait;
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
export type SavedColumns = unknown[] | { [field: string]: Column } | null;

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

/** What the world's tracking queries have yet to report. */
export type SavedTracking = {
  /** The world's read count, which every stamp is a value of. */
  reads: number;
  stamps: { trait: number; added: SavedPages | null; changed: SavedPages | null }[];
  readers: {
    /** The terms of the reader's query, which finds the same query again. */
    parameters: QueryParameter[];
    born: number;
    last: number;
    seen: SavedPages;
    /** The stamps of each tracked pair, by tracking term. */
    pairs: SavedPages[][];
    touched: { ids: number[]; count: number; cap: number } | null;
  }[];
};

/**
 * Everything a world holds, kept in memory. It names traits by themselves and keeps entity
 * handles as they were, so it loads into the world it was saved from or another of the process.
 */
export type SavedWorld = {
  traits: SavedTrait[];
  /** The list the save was taken with, which says what a load leaves on the world. */
  exclude: Set<Trait> | null;
  include: Set<Trait> | null;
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
