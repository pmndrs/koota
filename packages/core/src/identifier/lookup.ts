import { assertsEnabled } from '../build-flags';
import { assertEntityAllocated } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { getKeyEntry } from './entries';
import type { Identifier, IdentifierKey, IdentifierPair, KeyEntry } from './types';

/** The entry of a root key, which can be vacant. The caller may inspect it until the next mutation. */
export /* @inline @pure */ function findRootEntry(
  ctx: WorldContext,
  pair: IdentifierPair
): KeyEntry | undefined {
  return ctx.traitInstances[pair.identifier.id]?.identifier?.root.entries.get(pair.target);
}

export /* @inline @pure */ function lookupIdentifier(
  ctx: WorldContext,
  pair: IdentifierPair
): Entity | undefined {
  return findRootEntry(ctx, pair)?.owner;
}

export /* @inline @pure */ function lookupScopedIdentifier(
  ctx: WorldContext,
  scope: Entity,
  pair: IdentifierPair
): Entity | undefined {
  const eid = getEntityId(scope);
  return ctx.traitInstances[pair.identifier.id]?.identifier?.scopePages?.[eid >>> 10]?.[
    eid & 1023
  ]?.entries.get(pair.target)?.owner;
}

export function lookupAllIdentifiers(
  ctx: WorldContext,
  pair: IdentifierPair,
  scope: Entity | undefined
): Entity[] {
  const index = ctx.traitInstances[pair.identifier.id]?.identifier;
  const scopeId = scope === undefined ? 0 : getEntityId(scope);
  const entry = (
    scope === undefined ? index?.root : index?.scopePages?.[scopeId >>> 10]?.[scopeId & 1023]
  )?.entries.get(pair.target);
  if (entry?.owner === undefined) return [];
  return entry.owners === undefined ? [entry.owner] : entry.owners.slice();
}

/** Queries match local keys in every scope while lookup resolves a particular scope. */
export function lookupAllIdentifierScopes(ctx: WorldContext, pair: IdentifierPair): Entity[] {
  const result = lookupAllIdentifiers(ctx, pair, undefined);
  const scopes = ctx.traitInstances[pair.identifier.id]?.identifier?.scopes;
  if (scopes !== undefined) {
    for (const scope of scopes) {
      const entry = scope.entries.get(pair.target);
      if (entry?.owner === undefined) continue;
      if (entry.owners === undefined) result.push(entry.owner);
      else for (const entity of entry.owners) result.push(entity);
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
  return index !== undefined && getKeyEntry(index, eid)?.key === pair.target;
}

export /* @inline */ function getIdentifierTarget<K extends IdentifierKey>(
  ctx: WorldContext,
  entity: Entity,
  identifier: Identifier<K>
): K | undefined {
  if (assertsEnabled) assertEntityAllocated(ctx, entity);
  const eid = getEntityId(entity);
  return ctx.traitInstances[identifier.id]?.identifier?.targets[eid >>> 10]?.[eid & 1023]?.key as
    K | undefined;
}
