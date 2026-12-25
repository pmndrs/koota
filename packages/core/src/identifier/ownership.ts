import { assertsEnabled } from '../build-flags';
import { reconcileWrite } from '../command/batch';
import type { WriteBatch } from '../command/types';
import { isEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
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
import { findKeyEntry, getKeyEntry, releaseKey, takeKey } from './entries';
import type { IdentifierKey, IdentifierPair, KeyEntry } from './types';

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
  const held = getKeyEntry(index, getEntityId(entity));
  const previous = held?.key;
  if (previous === pair.target) return;
  const { scope: scopeRelation, exclusive } = pair.identifier[$internal];
  const parent =
    scopeRelation === undefined ? undefined : getExclusiveTarget(ctx, scopeRelation, entity);
  const entry = findKeyEntry(index, parent, pair.target);
  if (!canClaimIdentifier(ctx, entity, pair, entry?.owner)) return;
  if (held === undefined) return takeIdentifier(ctx, entity, data, pair, parent, entry, batch);

  releaseKey(index, entity, held);
  takeKey(index, entity, parent, pair.target, exclusive, entry);
  reconcileWrite(ctx, entity, batch, reconcileIdentifierAssignment, data, pair, previous, false);
  notifyReplacedTarget(entity, batch, data, previous!);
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
  parent: Entity | undefined,
  entry: KeyEntry | undefined,
  batch: WriteBatch | undefined
) {
  const { exclusive } = pair.identifier[$internal];
  takeKey(instance.identifier!, entity, parent, pair.target, exclusive, entry);
  holdTraitMembership(getEntityId(entity), instance);
  if (instance.quiet && isIdentifierQuiet(instance)) return;
  // The identifier's trait reconciles with the other traits of a batch.
  const alone = batch === undefined;
  if (!alone) batch.traits[batch.traitCount++] = instance;
  reconcileWrite(ctx, entity, batch, reconcileIdentifierAssignment, instance, pair, undefined, alone);
  notifyTraitAdded(entity, batch, instance, pair.target);
}

/**
 * A key the entity reserved at the call is its own to claim, and so is one reserved by a command
 * that failed or was dropped with its entity. See reservation.ts.
 */
export function canClaimIdentifier(
  ctx: WorldContext,
  entity: Entity,
  pair: IdentifierPair,
  owner: Entity | undefined
) {
  if (owner === undefined || owner === entity || !pair.identifier[$internal].exclusive) return true;
  if (!isEntityAllocated(ctx.entityIndex, owner)) return true;
  if (assertsEnabled) {
    throw new Error(
      `Koota: [IDENTIFIER_TAKEN] Identifier ${pair.identifier.id} key ${JSON.stringify(pair.target)} belongs to entity ${owner}.`
    );
  }
  return false;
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
  const entry = page[eid & 1023]!;
  const { key } = entry;
  page[eid & 1023] = undefined;
  releaseKey(index, entity, entry);
  return key;
}

/** Tell the subscribers of the key an entity holds, before the key is released. */
export function emitIdentifierRemoval(instance: TraitInstance, entity: Entity) {
  const hook = instance.removeHook;
  if (!hasSubscribers(hook)) return;
  emitSubscribers(hook, entity, getKeyEntry(instance.identifier!, getEntityId(entity))!.key);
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
