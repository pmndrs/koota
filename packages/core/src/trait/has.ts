import { readArchetypeId } from '../archetype/entity-rows';
import { sharedRows } from '../archetype/space';
import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { assertEntityAllocated } from '../entity/entity-index';
import { ENTITY_ID_MASK, getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { getIdentifierTarget, hasIdentifier } from '../identifier/lookup';
import type { Identifier, IdentifierPair } from '../identifier/types';
import { $held, $internal, $movedSparse } from '../internal';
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
import type { EntityAccess } from '../storage/types';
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

/**
 * Whether an entity of a world with entity methods has a trait, by what the trait itself holds. A
 * table trait holds its archetype list on $held and has no $movedSparse. Born-sparse traits have
 * no $held and a trait some world stores by entity id carries $movedSparse, so V8 constant-folds
 * all three cases without a mutable length load.
 */
export /* @inline */ function hasSharedTrait(entity: Entity, trait: Trait): boolean {
  const held = (trait as EntityAccess)[$held];
  if (held === undefined || (trait as EntityAccess)[$movedSparse] === true) {
    return hasSparseTrait(entity, trait);
  }
  return held[readArchetypeId(sharedRows, getEntityId(entity))] === true;
}

/** The same for a trait that some world stores by entity id. */
/* @inline */ function hasSparseTrait(entity: Entity, trait: Trait): boolean {
  const eid = getEntityId(entity);
  const held = (trait as EntityAccess)[$held];
  // An identifier reads the same mask slot as its backing trait.
  const mask = trait[$internal].sharedMask;
  const byEntity = (mask.table[eid >>> 10][(eid & 1023) << 2] & mask.bit) !== 0;
  // An entity can hold the trait in its row only while some world keeps the trait in tables.
  if (byEntity || held === undefined || mask.tables === 0) return byEntity;
  return held[readArchetypeId(sharedRows, eid)] === true;
}

/**
 * The code the Vite plugin puts in place of entity.has(Trait). It is no public API. Each check is
 * a function of its own, so V8 sees one trait in it. A trait that some world stores by entity id
 * has another shape, and one check for all traits would no longer fold what the trait holds.
 */
export function createTraitCheck(trait: Trait): (entity: Entity) => boolean {
  if (assertsEnabled) return (entity) => entity.has(trait);
  return compileFunction(
    'trait',
    '$held',
    '$movedSparse',
    'readArchetypeId',
    'rows',
    'hasSparseTrait',
    `// ${trait.id}
    return function (entity) {
      var held = trait[$held];
      if (held === undefined || trait[$movedSparse] === true) return hasSparseTrait(entity, trait);
      return held[readArchetypeId(rows, entity & ${ENTITY_ID_MASK})] === true;
    };`
  )(trait, $held, $movedSparse, readArchetypeId, sharedRows, hasSparseTrait);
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
