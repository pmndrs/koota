import type { Entity } from '../entity/types';
import type { $internal } from '../internal';
import type { DefinitionMeta } from '../meta';
import type { QueryInstance } from '../query/types';
import type { Relation } from '../relation/types';
import type { SharedMaskSlot } from '../trait/mask-table';
import type { TagTrait } from '../trait/types';
import { $identifier, $identifierPair } from './identifier';
import type { lookupAllIdentifierScopes } from './lookup';
import type {
  addIdentifierPair,
  canClaimIdentifier,
  emitIdentifierRemoval,
  releaseIdentifierTrait,
  removeDyingIdentifier,
  takeIdentifier,
} from './ownership';
import type { rememberPendingScope, reserveKey } from './reservation';
import type { moveScopedIdentifiers, releaseConflictingRootKeys, validateScopeMove } from './scope';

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
    // What core calls of the identifier domain. The definition carries it, so a program that
    // declares no identifier bundles none of that code.
    readonly add: typeof addIdentifierPair;
    readonly take: typeof takeIdentifier;
    readonly canClaim: typeof canClaimIdentifier;
    readonly remove: typeof releaseIdentifierTrait;
    readonly emitRemoval: typeof emitIdentifierRemoval;
    readonly removeDying: typeof removeDyingIdentifier;
    readonly reserve: typeof reserveKey;
    readonly lookupScopes: typeof lookupAllIdentifierScopes;
  };
  (key: K): IdentifierPair<K>;
};

/** An exact key term used to assign, remove, test, look up or query a mapping. */
export type IdentifierPair<K extends IdentifierKey = any> = {
  readonly [$identifierPair]: true;
  readonly identifier: Identifier<K>;
  readonly target: K;
};

/** What a relation calls of the identifiers it scopes. Their definitions give it to the relation. */
export type IdentifierScoping = {
  validateMove: typeof validateScopeMove;
  move: typeof moveScopedIdentifiers;
  releaseConflicts: typeof releaseConflictingRootKeys;
  remember: typeof rememberPendingScope;
};

/** The owners of a shared key, with the copy that lookups share until an owner comes or goes. */
export type OwnerList = Entity[] & { snapshot?: readonly Entity[] };

export type IdentifierIndex = {
  /** Entity id to key, paged like trait storage. Undefined means no assignment. */
  targets: (IdentifierKey | undefined)[][];
  /** Store one owner directly and promote to a dense array when a key is shared. */
  owners: Map<IdentifierKey, Entity | OwnerList>;
  /** Non-root scopes are allocated only for scoped identifiers. */
  scopes: Map<Entity, Map<IdentifierKey, Entity | OwnerList>> | undefined;
  /** Direct parent-id lookup of the same buckets held in scopes. */
  scopeOwners: (Map<IdentifierKey, Entity | OwnerList> | undefined)[][] | undefined;
  /** Remember each assignment's scope independently of relation destruction order. */
  scopeTargets: (Entity | undefined)[][] | undefined;
  /** Entity id to its shared-owner offset. Allocated only when a key is shared. */
  positions: (number | undefined)[][] | undefined;
  /** Static queries that filter by a key, so an assignment visits only the queries for its key. */
  queries: Map<IdentifierKey, QueryInstance[]>;
};
