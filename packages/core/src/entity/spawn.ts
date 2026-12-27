import { isArchetypeQuiet } from '../archetype/graph';
import { holdPlacedTrait, placeWithOneTrait } from '../archetype/move';
import { placeRow } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { publishBatch } from '../command/batch';
import { deferCommand, runRootCommand } from '../command/buffer';
import { SPAWN_MANY, SPAWN_ONE } from '../command/ops';
import { reserveIdentifiers, reserveIdentifier } from '../identifier/reservation';
import { $internal } from '../internal';
import { reconcileSpawn, reconcileTraitQueries } from '../query/reconciliation';
import { IsExcluded } from '../query/terms';
import { isDyingTarget } from '../relation/cascade';
import { isRelationPair } from '../relation/relation';
import { emitTraitAdded } from '../trait/hooks';
import { hasTraitMembership } from '../trait/membership';
import type { ConfigurableTrait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { releaseUnpublishedEntity } from './destroy';
import { activateEntity, reserveEntity } from './entity-index';
import { getEntityId } from './handle';
import { placeEntity } from './placement';
import type { Entity } from './types';

/* Keep the caller's rest array local so empty and single spawns can pass their input directly. */
export function spawnMany(ctx: WorldContext, ...traits: ConfigurableTrait[]) {
  if (ctx.destroying !== undefined) {
    for (let i = traits.length - 1; i >= 0; i--) {
      if (targetsDyingEntity(ctx, traits[i])) traits.splice(i, 1);
    }
  }
  const entity = reserveEntity(ctx.entityIndex);
  if (ctx.deferDepth !== 0) {
    reserveIdentifiers(ctx, entity, traits);
    deferCommand(ctx, SPAWN_MANY, entity, traits, undefined);
  } else runRootCommand(ctx, applySpawnMany, entity, traits, undefined);
  return entity;
}

export function spawnEntity(ctx: WorldContext, config?: ConfigurableTrait): Entity {
  if (ctx.destroying !== undefined && config && targetsDyingEntity(ctx, config)) config = undefined;
  const entity = reserveEntity(ctx.entityIndex);
  if (ctx.deferDepth !== 0) {
    if (typeof config === 'object' && !Array.isArray(config)) reserveIdentifier(ctx, entity, config);
    deferCommand(ctx, SPAWN_ONE, entity, config, undefined);
  } else runRootCommand(ctx, applySpawnOne, entity, config, undefined);
  return entity;
}

// A destroy hook can name a target whose incoming relations have already been detached.
function targetsDyingEntity(ctx: WorldContext, config: ConfigurableTrait) {
  return (
    isRelationPair(config) && typeof config.target === 'number' && isDyingTarget(ctx, config.target)
  );
}

/** The world needs its own entity synchronously, including during reset. */
export function spawnWorldEntity(ctx: WorldContext): Entity {
  const entity = reserveEntity(ctx.entityIndex);
  applySpawnOne(ctx, entity, IsExcluded);
  return entity;
}

export function applySpawnOne(ctx: WorldContext, entity: Entity, config?: ConfigurableTrait) {
  applySpawn(ctx, entity, config, undefined);
}

export function applySpawnMany(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  applySpawn(ctx, entity, undefined, traits);
}

/** One publication boundary for both input forms and for immediate and deferred commands. */
/* @inline */
function applySpawn(
  ctx: WorldContext,
  entity: Entity,
  config: ConfigurableTrait | undefined,
  traits: ConfigurableTrait[] | undefined
) {
  let single: TraitInstance | undefined;
  try {
    if (traits !== undefined) {
      placeEntity(ctx, entity, traits);
    } else if (config === undefined) {
      placeRow(ctx.archetypes, ctx.archetypes.root, entity, getEntityId(entity));
    } else {
      const tuple = Array.isArray(config);
      const trait = tuple ? config[0] : config;
      if (typeof trait === 'function' && trait[$internal].kind === 'trait') {
        single = placeWithOneTrait(ctx, entity, trait, tuple ? config[1] : undefined);
      } else placeEntity(ctx, entity, [config]);
    }
  } catch (error) {
    releaseUnpublishedEntity(ctx, entity);
    throw error;
  }

  publishPlaced(ctx, entity, single);
}

/** Whether nobody is to be told of an entity with the traits of an archetype. */
export function isSpawnQuiet(ctx: WorldContext, archetype: Archetype) {
  return (
    isArchetypeQuiet(archetype) &&
    ctx.notQueries.length === 0 &&
    ctx.entitySpawnSubscriptions.size === 0
  );
}

/** Makes an entity whose row is written alive and tells whoever listens. */
/* @inline */
export function publishPlaced(ctx: WorldContext, entity: Entity, single?: TraitInstance) {
  // Hooks see the final row. A hook failure leaves the published entity alive.
  activateEntity(ctx.entityIndex, entity);
  const batch = ctx.writeBatch;
  if (
    ctx.notQueries.length ||
    (single ? !single.quiet : batch.traitCount || batch.updateCount || batch.hookCount)
  ) {
    publishSpawn(ctx, entity, single);
  }
  if (ctx.entitySpawnSubscriptions.size) emitEntitySpawn(ctx, entity);
}

function publishSpawn(ctx: WorldContext, entity: Entity, single?: TraitInstance) {
  if (single && ctx.notQueries.length === 0) {
    reconcileTraitQueries(ctx, entity, single, 'add');
    emitTraitAdded(entity, single, undefined);
    return;
  }
  if (single) holdPlacedTrait(ctx, single);
  publishBatch(ctx, entity, ctx.writeBatch, 0, 0, 0, 0, reconcileSpawn);
}

function emitEntitySpawn(ctx: WorldContext, entity: Entity) {
  if (hasTraitMembership(ctx, entity, IsExcluded)) return;
  for (const sub of ctx.entitySpawnSubscriptions) sub(entity);
}
