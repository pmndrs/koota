import { runAtRest } from '../command/buffer';
import { isEntityAlive, isEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { isRelationPair } from '../relation/relation';
import { getExclusiveTarget } from '../relation/targets';
import type { Relation, RelationPair } from '../relation/types';
import { ensureTraitInstance } from '../trait/registry';
import type { ConfigurableTrait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { findKeyEntry, getKeyEntry, reserveKey, vacateKey } from './entries';
import { isIdentifierPair } from './identifier';
import type { IdentifierIndex, IdentifierPair, KeyEntry } from './types';

/**
 * Inside a defer scope a spawn or an add takes its free exclusive keys at the call. Lookup
 * resolves the key to that entity from then on, so a find or create repeated in one scope makes
 * one entity. Membership, queries and hooks wait for the command to apply. A key that is already
 * held is left alone and the command is refused or accepted when it applies.
 *
 * A scoped key is reserved under the parent this scope has given the entity so far, or else
 * under the parent it has now. Removals and destroys still in the log are not seen.
 */
export function reserveIdentifiers(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  // Parents first, since a key can precede the parent it is scoped by.
  let keys = false;
  for (let i = 0; i < traits.length; i++) {
    const pair = traits[i];
    if (typeof pair === 'function' || Array.isArray(pair)) continue;
    if (isRelationPair(pair)) rememberPendingScope(ctx, entity, pair);
    else keys = true;
  }
  if (!keys) return;
  for (let i = 0; i < traits.length; i++) {
    const pair = traits[i];
    if (typeof pair === 'function' || Array.isArray(pair)) continue;
    if (isIdentifierPair(pair)) reservePairKey(ctx, entity, pair);
  }
}

/** The one pair of a spawn or an add, which names a parent or a key. */
export function reserveIdentifier(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair | IdentifierPair
) {
  if (isRelationPair(pair)) rememberPendingScope(ctx, entity, pair);
  else if (isIdentifierPair(pair)) reservePairKey(ctx, entity, pair);
}

function reservePairKey(ctx: WorldContext, entity: Entity, pair: IdentifierPair) {
  const { exclusive, scope: relation, trait } = pair.identifier[$internal];
  if (!exclusive) return;
  const scope = relation === undefined ? undefined : findPendingScope(ctx, relation, entity);
  // A command under a parent that is gone fails or lands in the root scope when it applies.
  if (scope !== undefined && !isEntityAllocated(ctx.entityIndex, scope)) return;
  const index = ensureTraitInstance(ctx, trait).identifier!;
  const found = findKeyEntry(index, scope, pair.target);
  if (found?.owner !== undefined) return;
  const reserved = ctx.reservedKeys;
  const count = ctx.reservedKeyCount;
  reserved[count] = index;
  reserved[count + 1] = reserveKey(index, entity, scope, pair.target, true, found);
  reserved[count + 2] = entity;
  ctx.reservedKeyCount = count + 3;
  runAtRest(ctx, clearReservations);
}

/** The parent a deferred spawn or add gives an entity decides where its later keys are reserved. */
function rememberPendingScope(ctx: WorldContext, entity: Entity, pair: RelationPair) {
  const relation = pair.relation[$internal];
  if (relation.scopedIdentifiers === undefined || typeof pair.target !== 'number') return;
  (ctx.pendingScopes[relation.trait.id] ??= new Map()).set(entity, pair.target);
  runAtRest(ctx, clearReservations);
}

function findPendingScope(ctx: WorldContext, relation: Relation, entity: Entity) {
  const pending = ctx.pendingScopes[relation[$internal].trait.id]?.get(entity);
  if (pending !== undefined) return pending;
  // A reserved handle has no parent until its spawn applies.
  return isEntityAlive(ctx.entityIndex, entity)
    ? getExclusiveTarget(ctx, relation, entity)
    : undefined;
}

/**
 * At rest every command has applied and claimed its key in the scope its entity landed in. A key
 * still reserved elsewhere belongs to a command that failed, was dropped with its entity or whose
 * entity changed parent on the way, so it is released. Until then a claim ignores such a key.
 */
function clearReservations(ctx: WorldContext) {
  const reserved = ctx.reservedKeys;
  const count = ctx.reservedKeyCount;
  for (let i = 0; i < count; i += 3) {
    const index = reserved[i] as IdentifierIndex;
    const entry = reserved[i + 1] as KeyEntry;
    const entity = reserved[i + 2] as Entity;
    const claimed = getKeyEntry(index, getEntityId(entity)) === entry;
    if (!claimed && entry.owner === entity) vacateKey(index, entry);
    reserved[i] = reserved[i + 1] = reserved[i + 2] = undefined;
  }
  ctx.reservedKeyCount = 0;
  const scopes = ctx.pendingScopes;
  for (let i = 0; i < scopes.length; i++) scopes[i]?.clear();
}
