import { assertsEnabled } from '../build-flags';
import { assertEntityAllocated } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { getIdentifierTarget, hasIdentifier } from '../identifier/lookup';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { resolveTargetQuery } from '../query/query';
import { ensureQueryInstance } from '../query/registry';
import { holdsEntity } from '../query/sources';
import {
  getFirstRelationTarget,
  getRelationTargets,
  hasRelationPair,
  hasRelationTargetInSet,
} from '../relation/targets';
import type { Relation, RelationPair } from '../relation/types';
import type { WorldContext } from '../world/types';
import { hasTraitMembership } from './membership';
import type { Trait } from './types';

export /* @inline */ function hasTrait(
  ctx: WorldContext,
  entity: Entity,
  trait: Trait | RelationPair | Identifier | IdentifierPair
): boolean {
  if (assertsEnabled) {
    assertEntityAllocated(ctx, entity);
  }

  if (typeof trait !== 'function') /* @cold */ {
    if (isIdentifierPair(trait)) return hasIdentifier(ctx, entity, trait);
    return hasEntityRelationPair(ctx, entity, trait);
  }
  // An identifier shares the id of its backing trait, so presence reads it directly.
  return hasTraitMembership(ctx, entity, trait as Trait);
}

/** The key an identifier gives the entity, or the first target of a relation. */
export /* @inline */ function getTraitTarget(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<any> | Identifier
) {
  if (isIdentifier(relation)) return getIdentifierTarget(ctx, entity, relation);
  return getFirstRelationTarget(ctx, relation, entity);
}

/** Every target of a relation, or the one key of an identifier as a list. */
export /* @inline */ function getTraitTargets(
  ctx: WorldContext,
  entity: Entity,
  relation: Relation<any> | Identifier
) {
  if (isIdentifier(relation)) {
    const target = getIdentifierTarget(ctx, entity, relation);
    return target === undefined ? [] : [target];
  }
  return getRelationTargets(ctx, relation, entity);
}

/**
 * Relation pairs including target queries. Kept out of line so the plain trait path
 * stays small, and kept thin so the optimizer can still inline the whole check.
 */
export function hasEntityRelationPair(
  ctx: WorldContext,
  entity: Entity,
  pair: RelationPair
): boolean {
  /* @cold */ if (pair.targetQuery) {
    if (!hasTraitMembership(ctx, entity, pair.relation[$internal].trait)) return false;
    const targetQuery = resolveTargetQuery(pair.targetQuery);
    // The entity's own targets are checked against the filter's members, so the cost follows
    // the targets of one entity and not every match of the filter.
    const members = ensureQueryInstance(ctx, targetQuery);
    return hasRelationTargetInSet(ctx, pair.relation, entity, {
      has: (target) => holdsEntity(ctx, members, target as Entity),
    });
  }
  return hasRelationPair(ctx, entity, pair);
}
