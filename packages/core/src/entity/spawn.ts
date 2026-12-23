import { holdPlacedTrait, placeWithOneTrait, placeWithTraits } from '../archetype/move';
import { placeRow } from '../archetype/rows';
import type { Archetype } from '../archetype/types';
import { publishBatch } from '../command/batch';
import { deferCommand, runRootCommand } from '../command/buffer';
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
import { placeMixedTraits } from './placement';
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
    deferCommand(ctx, applyMany, entity, traits, undefined);
  } else runRootCommand(ctx, applyMany, entity, traits, undefined);
  return entity;
}

export function spawnEntity(ctx: WorldContext, config?: ConfigurableTrait): Entity {
  if (ctx.destroying !== undefined && config && targetsDyingEntity(ctx, config)) config = undefined;
  const entity = reserveEntity(ctx.entityIndex);
  if (ctx.deferDepth !== 0) {
    if (typeof config === 'object' && !Array.isArray(config)) reserveIdentifier(ctx, entity, config);
    deferCommand(ctx, applyOne, entity, config, undefined);
  } else runRootCommand(ctx, applyOne, entity, config, undefined);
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
  applyOne(ctx, entity, IsExcluded);
  return entity;
}

/**
 * Places an entity that a load has written into the index as live, in the table it had and with
 * everything it held. Every loaded entity is live before the first is placed, so a pair can name
 * one placed later. The saved world may never have had the tables a spawn makes on its way, so
 * the entity goes straight to its own.
 */
export function placeLoadedEntity(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[],
  table: Archetype
) {
  runRootCommand(ctx, applyLoaded, entity, traits, table);
}

function applyLoaded(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[],
  table: Archetype
) {
  if (traits.length === 0) placeRow(ctx.archetypes, table, entity, getEntityId(entity));
  else placeMixedTraits(ctx, entity, traits, table);
  const batch = ctx.writeBatch;
  if (ctx.notQueries.length || batch.traitCount || batch.updateCount || batch.hookCount) {
    publishSpawn(ctx, entity);
  }
}

function applyOne(ctx: WorldContext, entity: Entity, config?: ConfigurableTrait) {
  applySpawn(ctx, entity, config, undefined);
}

function applyMany(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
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
      if (!placeWithTraits(ctx, entity, traits)) placeMixedTraits(ctx, entity, traits);
    } else if (config === undefined) {
      placeRow(ctx.archetypes, ctx.archetypes.root, entity, getEntityId(entity));
    } else {
      const tuple = Array.isArray(config);
      const trait = tuple ? config[0] : config;
      if (typeof trait === 'function' && trait[$internal].kind === 'trait') {
        single = placeWithOneTrait(ctx, entity, trait, tuple ? config[1] : undefined);
      } else placeMixedTraits(ctx, entity, [config]);
    }
  } catch (error) {
    releaseUnpublishedEntity(ctx, entity);
    throw error;
  }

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
