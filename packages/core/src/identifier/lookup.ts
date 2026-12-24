import { assertsEnabled } from '../build-flags';
import { assertEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { isInteger } from './integer-map';
import type { Identifier, IdentifierIndex, IdentifierKey, IdentifierPair, KeySpace } from './types';

/** The space that holds the owners of a key. */
export /* @inline @pure */ function getKeySpace(
  index: IdentifierIndex,
  key: IdentifierKey
): KeySpace {
  return isInteger(key) ? index.integers : index;
}

/** The root key's stored owner or shared list. The caller may inspect it until the next mutation. */
export /* @inline @pure */ function getRootIdentifierOwners(ctx: WorldContext, pair: IdentifierPair) {
  const index = ctx.traitInstances[pair.identifier.id]?.identifier;
  if (index === undefined) return undefined;
  const key = pair.target;
  return isInteger(key) ? index.integers.owners.get(key) : index.owners.get(key);
}

export /* @inline @pure */ function lookupIdentifier(
  ctx: WorldContext,
  pair: IdentifierPair
): Entity | undefined {
  const owners = getRootIdentifierOwners(ctx, pair);
  return typeof owners === 'number' ? owners : owners?.[0];
}

export /* @inline @pure */ function lookupScopedIdentifier(
  ctx: WorldContext,
  scope: Entity,
  pair: IdentifierPair
): Entity | undefined {
  const index = ctx.traitInstances[pair.identifier.id]?.identifier;
  if (index === undefined) return undefined;
  const eid = getEntityId(scope);
  const key = pair.target;
  const owners = isInteger(key)
    ? index.integers.scopeOwners?.[eid >>> 10]?.[eid & 1023]?.get(key)
    : index.scopeOwners?.[eid >>> 10]?.[eid & 1023]?.get(key);
  return typeof owners === 'number' ? owners : owners?.[0];
}

export function lookupAllIdentifiers(
  ctx: WorldContext,
  pair: IdentifierPair,
  scope: Entity | undefined
): Entity[] {
  const index = ctx.traitInstances[pair.identifier.id]?.identifier;
  if (index === undefined) return [];
  const space = getKeySpace(index, pair.target);
  const scopeId = scope === undefined ? 0 : getEntityId(scope);
  const owners = (
    scope === undefined ? space.owners : space.scopeOwners?.[scopeId >>> 10]?.[scopeId & 1023]
  )?.get(pair.target);
  return typeof owners === 'number' ? [owners] : owners === undefined ? [] : owners.slice();
}

/** Queries match local keys in every scope while lookup resolves a particular scope. */
export function lookupAllIdentifierScopes(ctx: WorldContext, pair: IdentifierPair): Entity[] {
  const result = lookupAllIdentifiers(ctx, pair, undefined);
  const index = ctx.traitInstances[pair.identifier.id]?.identifier;
  const scopes = index && getKeySpace(index, pair.target).scopes;
  if (scopes !== undefined) {
    for (const owners of scopes.values()) {
      const match = owners.get(pair.target);
      if (typeof match === 'number') result.push(match);
      else if (match !== undefined) for (const entity of match) result.push(entity);
    }
  }
  return result;
}

export /* @inline @pure */ function hasIdentifier(
  ctx: WorldContext,
  entity: Entity,
  pair: IdentifierPair
): boolean {
  const index = ctx.traitInstances[pair.identifier.id]?.identifier;
  const eid = getEntityId(entity);
  return index?.targets[eid >>> 10]?.[eid & 1023] === pair.target;
}

export /* @inline */ function getIdentifierTarget<K extends IdentifierKey>(
  ctx: WorldContext,
  entity: Entity,
  identifier: Identifier<K>
): K | undefined {
  if (assertsEnabled) assertEntityAllocated(ctx, entity);
  const eid = getEntityId(entity);
  return ctx.traitInstances[identifier.id]?.identifier?.targets[eid >>> 10]?.[eid & 1023] as
    K | undefined;
}
