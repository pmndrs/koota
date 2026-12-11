import { beginDefer, endDefer } from '../command/buffer';
import { enterTraitlessQueries } from '../query/reconciliation';
import { IsExcluded } from '../query/terms';
import { applyAddBatch, applyAddOne } from '../trait/add';
import { hasTraitMembership } from '../trait/membership';
import type { ConfigurableTrait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { allocateEntity } from './entity-index';
import type { Entity } from './types';

function emitEntitySpawn(ctx: WorldContext, entity: Entity) {
  if (!hasTraitMembership(ctx, entity, IsExcluded)) {
    for (const sub of ctx.entitySpawnSubscriptions) sub(entity);
  }
}

export function createEmptyEntity(ctx: WorldContext): Entity {
  const entity = allocateEntity(ctx.entityIndex);
  if (ctx.notQueries.length === 0 && ctx.entitySpawnSubscriptions.size === 0) return entity;

  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }

  return entity;
}

export function createEntityWithOne(ctx: WorldContext, config: ConfigurableTrait): Entity {
  const entity = allocateEntity(ctx.entityIndex);

  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    applyAddOne(ctx, entity, config);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }

  return entity;
}

/** Spawns an entity with several traits. The rest parameter keeps the caller's array local. */
export function createEntityRest(ctx: WorldContext, ...traits: ConfigurableTrait[]): Entity {
  const entity = allocateEntity(ctx.entityIndex);

  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);
    applyAddBatch(ctx, entity, traits);
    if (ctx.entitySpawnSubscriptions.size > 0) emitEntitySpawn(ctx, entity);
  } finally {
    endDefer(ctx);
  }

  return entity;
}
