import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { emitSubscribers, hasSubscribers } from '../hook/hook';
import { $internal } from '../internal';
import {
  reconcileDyingTraitQueries,
  reconcileKeyQueries,
  refreshTrackingQueries,
} from '../query/reconciliation';
import { batchQueryUpdates } from '../query/updates';
import { markTraitChanged } from '../query/tracking';
import { getExclusiveTarget } from '../relation/targets';
import { reconcileWrite } from '../trait/write-batch';
import { notifyReplacedTarget, notifyTraitAdded } from '../trait/hooks';
import { clearTraitMembership, setTraitMembership } from '../trait/membership';
import { getTraitInstance, registerTrait } from '../trait/registry';
import type { TraitInstance, WriteBatch } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { IdentifierIndex, IdentifierKey, IdentifierPair } from './types';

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
  const page = (index.targets[eid >>> 10] ??= []);
  const previous = page[eid & 1023];
  if (previous === pair.target) return;
  const scopeRelation = pair.identifier[$internal].scope;
  const scope =
    scopeRelation === undefined ? undefined : getExclusiveTarget(ctx, scopeRelation, entity);
  const ownerMap = getIdentifierOwners(index, scope);
  const owners = ownerMap.get(pair.target);
  if (typeof owners === 'number' && pair.identifier[$internal].exclusive) {
    if (assertsEnabled) {
      throw new Error(
        `Koota: [IDENTIFIER_TAKEN] Identifier ${trait.id} key ${JSON.stringify(pair.target)} belongs to entity ${owners}.`
      );
    }
    return;
  }

  if (previous !== undefined) releaseReplacedIdentifier(index, entity, previous, scope, ownerMap);
  if (index.scopeTargets !== undefined) (index.scopeTargets[eid >>> 10] ??= [])[eid & 1023] = scope;
  if (owners === undefined) {
    ownerMap.set(pair.target, entity);
  } else {
    addSharedIdentifierOwner(index, entity, pair.target, owners);
  }
  page[eid & 1023] = pair.target;
  if (previous === undefined) setTraitMembership(ctx, entity, data);

  reconcileWrite(ctx, entity, batch, reconcileIdentifierAssignment, data, pair, previous);
  if (previous !== undefined) notifyReplacedTarget(entity, batch, data, previous);
  notifyTraitAdded(entity, batch, data, pair.target);
}

/** Replacing a key is rare. Releasing the last old key may have removed this scope's bucket. */
function releaseReplacedIdentifier(
  index: IdentifierIndex,
  entity: Entity,
  previous: IdentifierKey,
  scope: Entity | undefined,
  ownerMap: Map<IdentifierKey, Entity | Entity[]>
) {
  releaseIdentifierOwner(index, entity, previous);
  if (scope !== undefined) {
    index.scopes!.set(scope, ownerMap);
    const scopeId = getEntityId(scope);
    (index.scopeOwners![scopeId >>> 10] ??= [])[scopeId & 1023] = ownerMap;
  }
}

/** Shared owners use one paged offset per entity for membership and swap removal. */
export function addSharedIdentifierOwner(
  index: IdentifierIndex,
  entity: Entity,
  target: IdentifierKey,
  owners: Entity | Entity[]
) {
  const positions = (index.positions ??= []);
  const eid = getEntityId(entity);
  const page = (positions[eid >>> 10] ??= []);
  if (typeof owners === 'number') {
    const previousId = getEntityId(owners);
    (positions[previousId >>> 10] ??= [])[previousId & 1023] = 0;
    page[eid & 1023] = 1;
    const scope = index.scopeTargets?.[eid >>> 10]?.[eid & 1023];
    getIdentifierOwners(index, scope).set(target, [owners, entity]);
  } else {
    page[eid & 1023] = owners.length;
    owners.push(entity);
  }
}

function reconcileIdentifierAssignment(
  ctx: WorldContext,
  entity: Entity,
  data: TraitInstance,
  pair: IdentifierPair,
  previous: IdentifierKey | undefined
) {
  if (ctx.queryRoot === undefined && ctx.subscribedQueryCount) {
    return batchQueryUpdates(ctx, entity, reconcileIdentifierAssignment, data, pair, previous);
  }
  if (previous === undefined) data.reconcileMembership?.(ctx, entity, data, 'add');
  if (data.identifier!.queries.size !== 0) {
    if (previous !== undefined) reconcileKeyQueries(ctx, entity, data, previous);
    reconcileKeyQueries(ctx, entity, data, pair.target);
  }
  if (previous !== undefined) {
    if (data.trackingQueries.length !== 0) refreshTrackingQueries(ctx, entity, data);
    markTraitChanged(ctx, entity, data);
  }
}

/** Release the mapping in both directions and return the key the entity held. */
function releaseIdentifier(entity: Entity, data: TraitInstance): IdentifierKey {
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
    const eid = getEntityId(entity);
    const position = index.positions![eid >>> 10][eid & 1023];
    const last = owners.pop()!;
    if (position < owners.length) {
      owners[position] = last;
      const lastId = getEntityId(last);
      index.positions![lastId >>> 10][lastId & 1023] = position;
    }
    if (owners.length !== 0) return;
  }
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
): Map<IdentifierKey, Entity | Entity[]> {
  if (scope === undefined) return index.owners;
  let owners = index.scopes!.get(scope);
  if (owners === undefined) {
    index.scopes!.set(scope, (owners = new Map()));
    const eid = getEntityId(scope);
    (index.scopeOwners![eid >>> 10] ??= [])[eid & 1023] = owners;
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
  clearTraitMembership(ctx, entity, instance);
  reconcileWrite(ctx, entity, batch, reconcileIdentifierRemoval, instance, target);
}

function reconcileIdentifierRemoval(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  target: IdentifierKey
) {
  if (ctx.queryRoot === undefined && ctx.subscribedQueryCount) {
    return batchQueryUpdates(ctx, entity, reconcileIdentifierRemoval, instance, target);
  }
  instance.reconcileMembership?.(ctx, entity, instance, 'remove');
  reconcileKeyQueries(ctx, entity, instance, target);
}

/**
 * Release the key of an entity that is being destroyed. The caller has told the subscribers. A
 * dying entity only leaves the queries of the trait and of the key.
 */
export function removeDyingIdentifier(ctx: WorldContext, entity: Entity, instance: TraitInstance) {
  const target = releaseIdentifier(entity, instance);
  const eid = getEntityId(entity);
  instance.masks[eid >>> 10][(eid & 1023) << 2] &= ~instance.bitflag;
  instance.version++;
  batchQueryUpdates(ctx, entity, exitIdentifierQueries, instance, target);
}

function exitIdentifierQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  target: IdentifierKey
) {
  if (instance.reconcileMembership !== undefined) {
    reconcileDyingTraitQueries(ctx, entity, instance, undefined);
  }
  // A query of the key requires the key, so the entity can only leave it.
  reconcileKeyQueries(ctx, entity, instance, target);
}
