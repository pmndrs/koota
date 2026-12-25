import type { Entity } from '../entity/types';
import type { $internal } from '../internal';
import type { DefinitionMeta } from '../meta';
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

/** What a scope keeps about one key. It outlives the owner and can be found again. */
export type KeyEntry = {
  key: IdentifierKey;
  /** The owner a lookup finds, the first one of a shared key. */
  owner: Entity | undefined;
  /** Every owner, once the key has had more than one. */
  owners: Entity[] | undefined;
  readonly scope: KeyScope;
  /** Whether the scope's vacant list has the entry. It stays there when its key is taken again. */
  listed: boolean;
};

/** The keys under one parent, or the root scope. */
export type KeyScope = {
  readonly parent: Entity | undefined;
  readonly entries: Map<IdentifierKey, KeyEntry>;
  /** Entries to reuse for new keys, once each. */
  readonly vacant: KeyEntry[];
  /** How many entries have an owner. */
  owned: number;
};

export type IdentifierIndex = {
  /** Entity id to the entry of its key, paged like trait storage. Undefined means no assignment. */
  targets: (KeyEntry | undefined)[][];
  root: KeyScope;
  /** Parents to their scopes, allocated only for scoped identifiers. */
  scopes: Map<Entity, KeyScope> | undefined;
  /** Direct parent-id lookup of the same scopes. */
  scopePages: (KeyScope | undefined)[][] | undefined;
  /** Entity id to its shared-owner offset. Allocated only when a key is shared. */
  positions: number[][] | undefined;
  /** Static queries that filter by a key, so an assignment visits only the queries for its key. */
  queries: Map<IdentifierKey, QueryInstance[]>;
};
