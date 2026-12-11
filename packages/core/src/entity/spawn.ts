import { placeWithTraits } from '../archetype/move';
import { placeEntity, placeRow } from '../archetype/rows';
import { beginDefer, endDefer } from '../command/buffer';
import { enterTraitlessQueries } from '../query/reconciliation';
import { IsExcluded } from '../query/terms';
import { applyAddTrait } from '../trait/add';
import { hasTraitMembership } from '../trait/membership';
import type { ConfigurableTrait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { allocateEntity } from './entity-index';
import { getEntityId } from './handle';
import type { Entity } from './types';

export function createEntity(ctx: WorldContext, traits: ConfigurableTrait[]): Entity {
  const entity = allocateEntity(ctx.entityIndex);
  const graph = ctx.archetypes;
  placeEntity(graph, entity);
  // Most entities are born with nobody listening, which takes one step. One with no traits goes
  // to the first archetype and one with traits straight to its own. A world with something to
  // settle takes the full path that does.
  if (
    !ctx.unsettled &&
    ctx.notQueries.length === 0 &&
    ctx.entitySpawnSubscriptions.size === 0 &&
    placeWithTraits(ctx, entity, traits)
  ) {
    return entity;
  }

  return finishEntity(ctx, entity, traits);
}

/**
 * The rest of a spawn that somebody listens to, or whose traits the short way cannot place. Kept
 * out of createEntity so the common spawn stays small enough to inline.
 */
export function finishEntity(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]): Entity {
  // Every entity has a row. One without a table trait waits in the first archetype.
  placeRow(ctx.archetypes, ctx.archetypes.root, entity, getEntityId(entity));
  beginDefer(ctx);
  try {
    if (ctx.notQueries.length !== 0) enterTraitlessQueries(ctx, entity);

    // Spawn is create then add. Plain traits that follow one another arrive in one move.
    if (traits.length !== 0) applyAddTrait(ctx, entity, traits);

    /* @cold */ if (
      ctx.entitySpawnSubscriptions.size > 0 &&
      !hasTraitMembership(ctx, entity, IsExcluded)
    ) {
      for (const sub of ctx.entitySpawnSubscriptions) sub(entity);
    }
  } finally {
    endDefer(ctx);
  }

  return entity;
}
