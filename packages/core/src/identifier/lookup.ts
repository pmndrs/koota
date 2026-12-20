import { assertsEnabled } from '../build-flags';
import { assertEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import type { Identifier, IdentifierKey, IdentifierPair } from './types';

/** The root key's stored owner or shared list. The caller may inspect it until the next mutation. */
export /* @inline @pure */ function getRootIdentifierOwners(ctx: WorldContext, pair: IdentifierPair) {
  return ctx.traitInstances[pair.identifier.id]?.identifier?.owners.get(pair.target);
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
  const eid = getEntityId(scope);
  const owners = ctx.traitInstances[pair.identifier.id]?.identifier?.scopeOwners?.[eid >>> 10]?.[
    eid & 1023
  ]?.get(pair.target);
  return typeof owners === 'number' ? owners : owners?.[0];
}

export function lookupAllIdentifiers(
  ctx: WorldContext,
  pair: IdentifierPair,
  scope: Entity | undefined
): Entity[] {
  const index = ctx.traitInstances[pair.identifier.id]?.identifier;
  const scopeId = scope === undefined ? 0 : getEntityId(scope);
  const owners = (
    scope === undefined ? index?.owners : index?.scopeOwners?.[scopeId >>> 10]?.[scopeId & 1023]
  )?.get(pair.target);
  return typeof owners === 'number' ? [owners] : owners === undefined ? [] : owners.slice();
}

/** Queries match local keys in every scope while lookup resolves a particular scope. */
export function lookupAllIdentifierScopes(ctx: WorldContext, pair: IdentifierPair): Entity[] {
  const result = lookupAllIdentifiers(ctx, pair, undefined);
  const scopes = ctx.traitInstances[pair.identifier.id]?.identifier?.scopes;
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
