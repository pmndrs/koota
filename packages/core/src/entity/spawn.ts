import {
  finishPlacedTrait,
  finishPlacement,
  placeWithOneTrait,
  placeWithTraits,
} from '../archetype/move';
import { placeEntity, placeRow } from '../archetype/rows';
import { beginDefer, endDefer } from '../command/buffer';
import { enterTraitlessQueries } from '../query/reconciliation';
import { IsExcluded } from '../query/terms';
import { applyAddOne, applyAddTrait } from '../trait/add';
import { hasTraitMembership } from '../trait/membership';
import type { ConfigurableTrait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { allocateEntity } from './entity-index';
import { getEntityId } from './handle';
import type { Entity } from './types';

export function createEmptyEntity(ctx: WorldContext): Entity {
  const entity = allocateEntity(ctx.entityIndex);
  const graph = ctx.archetypes;
  placeEntity(graph, entity);
  placeRow(graph, graph.root, entity, getEntityId(entity));
  if (!ctx.unsettled && ctx.notQueries.length === 0 && ctx.entitySpawnSubscriptions.size === 0) {
    return entity;
  }
  return finishEmptyEntity(ctx, entity);
}

function finishEmptyEntity(ctx: WorldContext, entity: Entity): Entity {
  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    /* @cold */ if (ctx.entitySpawnSubscriptions.size > 0) {
      for (const sub of ctx.entitySpawnSubscriptions) sub(entity);
    }
  } finally {
    endDefer(ctx);
  }
  return entity;
}

/** Tells the spawn subscribers of a new entity once it holds its traits. An excluded one is not told of. */
function emitEntitySpawn(ctx: WorldContext, entity: Entity) {
  if (hasTraitMembership(ctx, entity, IsExcluded)) return;
  for (const sub of ctx.entitySpawnSubscriptions) sub(entity);
}

export function createEntityWithOne(ctx: WorldContext, config: ConfigurableTrait): Entity {
  const entity = allocateEntity(ctx.entityIndex);
  const graph = ctx.archetypes;
  placeEntity(graph, entity);
  if (!ctx.unsettled && ctx.notQueries.length === 0) {
    const placed = placeWithOneTrait(ctx, entity, config);
    if (placed === 1 && ctx.entitySpawnSubscriptions.size === 0) return entity;
    if (placed !== 0) return notifyEntityWithOne(ctx, entity, config, placed === 2);
  }
  return finishEntityWithOne(ctx, entity, config);
}

/** The same as notifyEntity for an entity placed with one trait. */
function notifyEntityWithOne(
  ctx: WorldContext,
  entity: Entity,
  config: ConfigurableTrait,
  heard: boolean
): Entity {
  beginDefer(ctx);
  try {
    if (heard) finishPlacedTrait(ctx, entity, config);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }
  return entity;
}

function finishEntityWithOne(ctx: WorldContext, entity: Entity, config: ConfigurableTrait): Entity {
  placeRow(ctx.archetypes, ctx.archetypes.root, entity, getEntityId(entity));
  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    applyAddOne(ctx, entity, config);
    /* @cold */ if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }
  return entity;
}

/** Spawns an entity with several traits. The rest parameter keeps the caller's array local. */
export function createEntityRest(ctx: WorldContext, ...traits: ConfigurableTrait[]): Entity {
  return createEntity(ctx, traits);
}

export function createEntity(ctx: WorldContext, traits: ConfigurableTrait[]): Entity {
  const entity = allocateEntity(ctx.entityIndex);
  const graph = ctx.archetypes;
  placeEntity(graph, entity);
  // An entity goes straight to the row of its own archetype whenever its traits can be placed
  // in one step. With nobody listening that is the whole spawn, and otherwise the queries and
  // the hooks are told once it is in place. A world with something to settle takes the full
  // path that does, and so does one with a query an entity without traits is in.
  if (!ctx.unsettled && ctx.notQueries.length === 0) {
    const placed = placeWithTraits(ctx, entity, traits);
    if (placed === 1 && ctx.entitySpawnSubscriptions.size === 0) return entity;
    if (placed !== 0) return notifyEntity(ctx, entity, traits, placed === 2);
  }

  return finishEntity(ctx, entity, traits);
}

/**
 * The rest of a spawn placed in one step that somebody listens to. The queries of its traits
 * reconcile, the add hooks run and the spawn subscribers are told, in the order the full path
 * tells them. Kept out of createEntity so the common spawn stays small enough to inline.
 */
function notifyEntity(
  ctx: WorldContext,
  entity: Entity,
  traits: ConfigurableTrait[],
  heard: boolean
): Entity {
  beginDefer(ctx);
  try {
    if (heard) finishPlacement(ctx, entity, traits);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }
  return entity;
}

/**
 * The full path of a spawn, for traits the short way cannot place. The entity waits in the first
 * archetype and its traits are then added.
 */
export function finishEntity(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]): Entity {
  // Every entity has a row. One without a table trait waits in the first archetype.
  placeRow(ctx.archetypes, ctx.archetypes.root, entity, getEntityId(entity));
  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);

    // Spawn is create then add. Plain traits that follow one another arrive in one move.
    if (traits.length !== 0) applyAddTrait(ctx, entity, traits);

    /* @cold */ if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }

  return entity;
}
