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
import { isIdentifierPair } from './identifier';
import { dropIdentifierKey, getIdentifierOwners } from './ownership';
import type { IdentifierIndex, IdentifierKey, IdentifierPair } from './types';

/**
 * Inside a defer scope a spawn or an add takes its free exclusive keys at the call. Lookup
 * resolves the key to that entity from then on, so a find or create repeated in one scope makes
 * one entity. Membership, queries and hooks wait for the command to apply. A key that is already
 * held is left alone and the command is refused or accepted when it applies.
 *
 * A scoped key is reserved under the parent this scope has given the entity so far, or else
 * under the parent it has now. Removals and destroys still in the log are not seen.
 *
 * The two entry points only name each pair to its definition, which holds the work.
 */
export function reserveIdentifiers(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  // Parents first, since a key can precede the parent it is scoped by.
  let keys = false;
  for (let i = 0; i < traits.length; i++) {
    const pair = traits[i];
    if (typeof pair === 'function' || Array.isArray(pair)) continue;
    if (isRelationPair(pair)) pair.relation[$internal].scoping?.remember(ctx, entity, pair);
    else keys = true;
  }
  if (!keys) return;
  for (let i = 0; i < traits.length; i++) {
    const pair = traits[i];
    if (typeof pair === 'function' || Array.isArray(pair)) continue;
    if (isIdentifierPair(pair)) pair.identifier[$internal].reserve(ctx, entity, pair);
  }
}

/** The one pair of a spawn or an add, which names a parent or a key. */
export function reserveIdentifier(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair | IdentifierPair
) {
  if (isRelationPair(pair)) pair.relation[$internal].scoping?.remember(ctx, entity, pair);
  else if (isIdentifierPair(pair)) pair.identifier[$internal].reserve(ctx, entity, pair);
}

export function reserveKey(ctx: WorldContext, entity: Entity, pair: IdentifierPair) {
  const { exclusive, scope: relation, trait } = pair.identifier[$internal];
  if (!exclusive) return;
  const scope = relation === undefined ? undefined : findPendingScope(ctx, relation, entity);
  // A command under a parent that is gone fails or lands in the root scope when it applies.
  if (scope !== undefined && !isEntityAllocated(ctx.entityIndex, scope)) return;
  const index = ensureTraitInstance(ctx, trait).identifier!;
  const key = pair.target;
  const held = scope === undefined ? index.owners : index.scopes!.get(scope);
  if (held !== undefined && held.has(key)) return;
  getIdentifierOwners(index, scope).set(key, entity);
  const reserved = ctx.reservedKeys;
  const count = ctx.reservedKeyCount;
  reserved[count] = index;
  reserved[count + 1] = scope;
  reserved[count + 2] = key;
  reserved[count + 3] = entity;
  ctx.reservedKeyCount = count + 4;
  runAtRest(ctx, clearReservations);
}

/** The parent a deferred spawn or add gives an entity decides where its later keys are reserved. */
export function rememberPendingScope(ctx: WorldContext, entity: Entity, pair: RelationPair) {
  const relation = pair.relation[$internal];
  if (typeof pair.target !== 'number') return;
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
  for (let i = 0; i < count; i += 4) {
    const index = reserved[i] as IdentifierIndex;
    const scope = reserved[i + 1] as Entity | undefined;
    const key = reserved[i + 2] as IdentifierKey;
    const entity = reserved[i + 3] as Entity;
    const eid = getEntityId(entity);
    const claimed =
      index.targets[eid >>> 10]?.[eid & 1023] === key &&
      index.scopeTargets?.[eid >>> 10]?.[eid & 1023] === scope;
    if (!claimed) {
      const owners = scope === undefined ? index.owners : index.scopes!.get(scope);
      if (owners?.get(key) === entity) dropIdentifierKey(index, scope, owners, key);
    }
    reserved[i] = reserved[i + 1] = reserved[i + 2] = reserved[i + 3] = undefined;
  }
  ctx.reservedKeyCount = 0;
  const scopes = ctx.pendingScopes;
  for (let i = 0; i < scopes.length; i++) scopes[i]?.clear();
}
