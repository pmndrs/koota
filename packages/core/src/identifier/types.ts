import type { Entity } from '../entity/types';
import type { $internal } from '../internal';
import type { QueryInstance } from '../query/types';
import type { Relation } from '../relation/types';
import type { SharedMaskSlot } from '../trait/mask-table';
import type { TagTrait } from '../trait/types';
import { $identifier, $identifierPair } from './identifier';

export type IdentifierKey = string | number;

export type IdentifierOptions = {
  /** Whether each key can belong to only one entity per scope. Defaults to true. */
  exclusive?: boolean;
  /** An exclusive parent relation. Scoping enforces acyclicity and cascades parent deletion. */
  scope?: Relation;
};

/** A namespace with at most one key per entity. Keys are exclusive by default. */
export type Identifier<K extends IdentifierKey = any> = {
  readonly [$identifier]: true;
  readonly id: number;
  readonly [$internal]: {
    /** The id of the backing trait, where a query term reads a trait's id. */
    readonly id: number;
    readonly trait: TagTrait;
    readonly sharedMask: SharedMaskSlot;
    readonly exclusive: boolean;
    readonly scope: Relation | undefined;
  };
  (key: K): IdentifierPair<K>;
};

/** An exact key term used to assign, remove, test, look up or query a mapping. */
export type IdentifierPair<K extends IdentifierKey = any> = {
  readonly [$identifierPair]: true;
  readonly identifier: Identifier<K>;
  readonly target: K;
};

export type IdentifierIndex = {
  /** Entity id to key, paged like trait storage. Undefined means no assignment. */
  targets: (IdentifierKey | undefined)[][];
  /** Store one owner directly and promote to a dense array when a key is shared. */
  owners: Map<IdentifierKey, Entity | Entity[]>;
  /** Non-root scopes are allocated only for scoped identifiers. */
  scopes: Map<Entity, Map<IdentifierKey, Entity | Entity[]>> | undefined;
  /** Direct parent-id lookup of the same buckets held in scopes. */
  scopeOwners: (Map<IdentifierKey, Entity | Entity[]> | undefined)[][] | undefined;
  /** Remember each assignment's scope independently of relation destruction order. */
  scopeTargets: (Entity | undefined)[][] | undefined;
  /** Entity id to its shared-owner offset. Allocated only when a key is shared. */
  positions: number[][] | undefined;
  /** Static queries that filter by a key, so an assignment visits only the queries for its key. */
  queries: Map<IdentifierKey, QueryInstance[]>;
};
