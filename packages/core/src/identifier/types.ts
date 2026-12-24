import type { Entity } from '../entity/types';
import type { $internal } from '../internal';
import type { DefinitionMeta } from '../meta';
import type { QueryInstance } from '../query/types';
import type { Relation } from '../relation/types';
import type { SharedMaskSlot } from '../trait/mask-table';
import type { TagTrait } from '../trait/types';
import { $identifier, $identifierPair } from './identifier';
import type { IntegerMap } from './integer-map';

export type IdentifierKey = string | number;

export type IdentifierOptions = {
  /** Whether each key can belong to only one entity per scope. Defaults to true. */
  exclusive?: boolean;
  /** An exclusive parent relation. Scoping enforces acyclicity and cascades parent deletion. */
  scope?: Relation;
};

/** A namespace with at most one key per entity. Keys are exclusive by default. */
export type Identifier<K extends IdentifierKey = any> = {
  readonly meta?: DefinitionMeta;
  readonly [$identifier]: true;
  readonly id: number;
  readonly [$internal]: {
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

/** Keys to their owners. A shared key has a dense array, any other its one owner directly. */
export type OwnerMap = Pick<Map<any, Entity | Entity[]>, 'size' | 'get' | 'has'> & {
  set(key: IdentifierKey, owners: Entity | Entity[]): unknown;
  delete(key: IdentifierKey): unknown;
};

/** The owners of one kind of key, in the root scope and in every other. */
export type KeySpace<M extends OwnerMap = OwnerMap> = {
  owners: M;
  /** Non-root scopes are allocated only for scoped identifiers. */
  scopes: Map<Entity, M> | undefined;
  /** Direct parent-id lookup of the same buckets held in scopes. */
  scopeOwners: (M | undefined)[][] | undefined;
};

/** Holds the owners of any key but an integer, which has a space of its own. */
export type IdentifierIndex = KeySpace<Map<IdentifierKey, Entity | Entity[]>> & {
  integers: KeySpace<IntegerMap<Entity | Entity[]>>;
  /** Entity id to key, paged like trait storage. Undefined means no assignment. */
  targets: (IdentifierKey | undefined)[][];
  /** Remember each assignment's scope independently of relation destruction order. */
  scopeTargets: (Entity | undefined)[][] | undefined;
  /** Entity id to its shared-owner offset. Allocated only when a key is shared. */
  positions: number[][] | undefined;
  /** Static queries that filter by a key, so an assignment visits only the queries for its key. */
  queries: Map<IdentifierKey, QueryInstance[]>;
};
