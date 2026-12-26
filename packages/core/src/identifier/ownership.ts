import { assertsEnabled } from '../build-flags';
import { reconcileWrite } from '../command/batch';
import type { WriteBatch } from '../command/types';
import { isEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import { createSlotPage, setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { emitSubscribers, hasSubscribers } from '../hook/hook';
import { $internal } from '../internal';
import {
  reconcileDyingIdentifier,
  reconcileIdentifierAssignment,
  reconcileIdentifierRemoval,
} from '../query/reconciliation';
import { getExclusiveTarget } from '../relation/targets';
import { notifyReplacedTarget, notifyTraitAdded } from '../trait/hooks';
import {
  clearDyingTraitMembership,
  dropTraitMembership,
  holdTraitMembership,
} from '../trait/membership';
import { getTraitInstance, registerTrait } from '../trait/registry';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { IdentifierIndex, IdentifierKey, IdentifierPair, OwnerList } from './types';

/** The page of an entity id in one of the index's tables, made when it is not there. */
function openSlotPage<T>(table: (T | undefined)[][], eid: number): (T | undefined)[] {
  return table[eid >>> 10] ?? setPage(table, eid >>> 10, createSlotPage<T>());
}

/**
 * Validate ownership, write the mapping in both directions, then reconcile and notify. Part of a
 * multi-trait add, it takes that batch and leaves the later phases to it.
 */
export function addIdentifierPair(
  ctx: WorldContext,
  entity: Entity,
  pair: IdentifierPair,
  batch: WriteBatch | undefined
) {
  const trait = pair.identifier[$internal].trait;
  let data = getTraitInstance(ctx.traitInstances, trait);
  if (!data) {
    registerTrait(ctx, trait);
    data = getTraitInstance(ctx.traitInstances, trait);
  }
  if (!data) return;
  const index = data.identifier!;
  const eid = getEntityId(entity);
  const page = openSlotPage(index.targets, eid);
  const previous = page[eid & 1023];
  if (previous === pair.target) return;
  const scopeRelation = pair.identifier[$internal].scope;
  const scope =
    scopeRelation === undefined ? undefined : getExclusiveTarget(ctx, scopeRelation, entity);
  const ownerMap = getIdentifierOwners(index, scope);
  if (!canClaimIdentifier(ctx, entity, pair, ownerMap.get(pair.target))) return;
  if (previous === undefined) return takeIdentifier(ctx, entity, data, pair, scope, batch);

  releaseReplacedIdentifier(index, entity, previous, scope, ownerMap);
  recordIdentifierOwner(index, entity, pair, scope);
  reconcileWrite(ctx, entity, batch, reconcileIdentifierAssignment, data, pair, previous, false);
  notifyReplacedTarget(entity, batch, data, previous);
  notifyTraitAdded(entity, batch, data, pair.target);
}

/**
 * Gives an entity that holds no key one it was found free to claim. Nobody is told when the
 * identifier has no query or subscriber.
 */
export function takeIdentifier(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  pair: IdentifierPair,
  scope: Entity | undefined,
  batch: WriteBatch | undefined
) {
  recordIdentifierOwner(instance.identifier!, entity, pair, scope);
  holdTraitMembership(getEntityId(entity), instance);
  if (instance.quiet && isIdentifierQuiet(instance)) return;
  // The identifier's trait reconciles with the other traits of a batch.
  const alone = batch === undefined;
  if (!alone) batch.traits[batch.traitCount++] = instance;
  reconcileWrite(ctx, entity, batch, reconcileIdentifierAssignment, instance, pair, undefined, alone);
  notifyTraitAdded(entity, batch, instance, pair.target);
}

/** Writes the mapping in both directions. */
function recordIdentifierOwner(
  index: IdentifierIndex,
  entity: Entity,
  pair: IdentifierPair,
  scope: Entity | undefined
) {
  const eid = getEntityId(entity);
  const key = pair.target;
  const ownerMap = getIdentifierOwners(index, scope);
  if (index.scopeTargets !== undefined) openSlotPage(index.scopeTargets, eid)[eid & 1023] = scope;
  // An exclusive key that passed the check is free or reserved, for this entity or by a command
  // that never claimed it.
  const owners = pair.identifier[$internal].exclusive ? undefined : ownerMap.get(key);
  if (owners === undefined) ownerMap.set(key, entity);
  else addSharedIdentifierOwner(index, entity, key, owners);
  openSlotPage(index.targets, eid)[eid & 1023] = key;
}

/** The owners of the keys in a scope, without making room for a scope that has none. */
export function findIdentifierOwners(index: IdentifierIndex, scope: Entity | undefined) {
  return scope === undefined ? index.owners : index.scopes!.get(scope);
}

/**
 * A key the entity reserved at the call is its own to claim, and so is one reserved by a command
 * that failed or was dropped with its entity. See reservation.ts.
 */
export function canClaimIdentifier(
  ctx: WorldContext,
  entity: Entity,
  pair: IdentifierPair,
  owners: Entity | OwnerList | undefined
) {
  if (typeof owners !== 'number' || owners === entity || !pair.identifier[$internal].exclusive) {
    return true;
  }
  if (!isEntityAllocated(ctx.entityIndex, owners)) return true;
  if (assertsEnabled) {
    throw new Error(
      `Koota: [IDENTIFIER_TAKEN] Identifier ${pair.identifier.id} key ${JSON.stringify(pair.target)} belongs to entity ${owners}.`
    );
  }
  return false;
}

/** Replacing a key is rare. Releasing the last old key may have removed this scope's bucket. */
function releaseReplacedIdentifier(
  index: IdentifierIndex,
  entity: Entity,
  previous: IdentifierKey,
  scope: Entity | undefined,
  ownerMap: Map<IdentifierKey, Entity | OwnerList>
) {
  releaseIdentifierOwner(index, entity, previous);
  if (scope !== undefined) {
    index.scopes!.set(scope, ownerMap);
    const scopeId = getEntityId(scope);
    openSlotPage(index.scopeOwners!, scopeId)[scopeId & 1023] = ownerMap;
  }
}

/** Shared owners use one paged offset per entity for membership and swap removal. */
export function addSharedIdentifierOwner(
  index: IdentifierIndex,
  entity: Entity,
  target: IdentifierKey,
  owners: Entity | OwnerList
) {
  const positions = (index.positions ??= []);
  const eid = getEntityId(entity);
  const page = openSlotPage(positions, eid);
  if (typeof owners === 'number') {
    const previousId = getEntityId(owners);
    openSlotPage(positions, previousId)[previousId & 1023] = 0;
    page[eid & 1023] = 1;
    const scope = index.scopeTargets?.[eid >>> 10]?.[eid & 1023];
    getIdentifierOwners(index, scope).set(target, [owners, entity]);
  } else {
    if (owners.snapshot !== undefined) owners.snapshot = undefined;
    page[eid & 1023] = owners.length;
    owners.push(entity);
  }
}

/** Whether no query filters by a key of the identifier. */
export function isIdentifierQuiet(instance: TraitInstance): boolean {
  return instance.identifier!.queries.size === 0;
}

/** Release the mapping in both directions and return the key the entity held. */
export function releaseIdentifier(entity: Entity, data: TraitInstance): IdentifierKey {
  const eid = getEntityId(entity);
  const index = data.identifier!;
  const page = index.targets[eid >>> 10];
  const target = page[eid & 1023]!;
  releaseIdentifierOwner(index, entity, target);
  page[eid & 1023] = undefined;
  if (index.scopeTargets !== undefined) index.scopeTargets[eid >>> 10][eid & 1023] = undefined;
  return target;
}

export /* @inline */ function releaseIdentifierOwner(
  index: IdentifierIndex,
  entity: Entity,
  target: IdentifierKey
) {
  const eid = getEntityId(entity);
  const scope = index.scopeTargets?.[eid >>> 10]?.[eid & 1023];
  const ownerMap = scope === undefined ? index.owners : index.scopes!.get(scope)!;
  const owners = ownerMap.get(target);
  if (typeof owners === 'object') {
    if (owners.snapshot !== undefined) owners.snapshot = undefined;
    const eid = getEntityId(entity);
    const position = index.positions![eid >>> 10][eid & 1023]!;
    const last = owners.pop()!;
    if (position < owners.length) {
      owners[position] = last;
      const lastId = getEntityId(last);
      index.positions![lastId >>> 10][lastId & 1023] = position;
    }
    if (owners.length !== 0) return;
  }
  dropIdentifierKey(index, scope, ownerMap, target);
}

/** Forget a key that has no owner left, and its scope's bucket once that holds no key. */
export function dropIdentifierKey(
  index: IdentifierIndex,
  scope: Entity | undefined,
  ownerMap: Map<IdentifierKey, Entity | OwnerList>,
  target: IdentifierKey
) {
  ownerMap.delete(target);
  if (scope !== undefined && ownerMap.size === 0) {
    index.scopes!.delete(scope);
    const scopeId = getEntityId(scope);
    const page = index.scopeOwners![scopeId >>> 10];
    if (page[scopeId & 1023] === ownerMap) page[scopeId & 1023] = undefined;
  }
}

/** Root ownership uses the same map as an unscoped identifier. */
export function getIdentifierOwners(
  index: IdentifierIndex,
  scope: Entity | undefined
): Map<IdentifierKey, Entity | OwnerList> {
  if (scope === undefined) return index.owners;
  let owners = index.scopes!.get(scope);
  if (owners === undefined) {
    index.scopes!.set(scope, (owners = new Map()));
    const eid = getEntityId(scope);
    openSlotPage(index.scopeOwners!, eid)[eid & 1023] = owners;
  }
  return owners;
}

/** Tell the subscribers of the key an entity holds, before the key is released. */
export function emitIdentifierRemoval(instance: TraitInstance, entity: Entity) {
  const hook = instance.removeHook;
  if (!hasSubscribers(hook)) return;
  const eid = getEntityId(entity);
  const key = instance.identifier!.targets[eid >>> 10][eid & 1023];
  emitSubscribers(hook, entity, key);
}

/**
 * Release the key and membership, then reconcile the queries of the trait and of the key. The
 * caller has told the subscribers. Part of a removal of several traits, it takes that batch and
 * leaves the reconcile to it.
 */
export function releaseIdentifierTrait(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  batch: WriteBatch | undefined
) {
  const target = releaseIdentifier(entity, instance);
  dropTraitMembership(getEntityId(entity), instance);
  // The identifier's trait reconciles with the other traits of a batch.
  const alone = batch === undefined;
  if (!alone) batch.traits[batch.traitCount++] = instance;
  reconcileWrite(ctx, entity, batch, reconcileIdentifierRemoval, instance, target, alone);
}

/**
 * Release the key of an entity that is being destroyed. The caller has told the subscribers. A
 * dying entity only leaves the queries of the trait and of the key.
 */
export function removeDyingIdentifier(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const target = releaseIdentifier(entity, instance);
  clearDyingTraitMembership(ctx, entity, instance);
  reconcileDyingIdentifier(ctx, entity, instance, target);
}
