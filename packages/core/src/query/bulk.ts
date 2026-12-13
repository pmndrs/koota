import type { Archetype } from '../archetype/types';
import { runCommand } from '../command/buffer';
import { isEntityAlive } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import { applyDestroyEntity } from '../entity/destroy';
import { destroyArchetypeEntities } from '../entity/destroy-batch';
import type { Identifier, IdentifierPair } from '../identifier/types';
import type { RelationPair } from '../relation/types';
import { addTraitsToArchetypes, applyAddTrait } from '../trait/add';
import { removeTraitsFromArchetypes, applyRemoveTraits } from '../trait/remove';
import type { ConfigurableTrait, Trait } from '../trait/types';
import type { EntityView } from '../view/entity-view';
import type { WorldContext } from '../world/types';
import { countArchetypeRows } from './archetypes';
import type { QueryInstance } from './types';

/**
 * Changes that reach every entity of a query view at once. A query that no test of marks
 * narrows holds whole archetypes, whose entities change together when nobody is told about
 * them. Any other change reaches the entities one by one, in the order the view gives them.
 */
function findWholeArchetypes(view: EntityView): Archetype[] | null {
  const query = view.binding.scope as QueryInstance;
  return query.rowFilter === null ? query.nodes : null;
}

/** Keep the view live until this command reaches the head of the log. */
export function destroyViewEntities(view: EntityView) {
  runCommand(view.ctx, applyDestroy, view.ctx.worldEntity!, view, undefined);
}

export function addTraitsToView(view: EntityView, traits: ConfigurableTrait[]) {
  if (traits.length !== 0) runCommand(view.ctx, applyAdd, view.ctx.worldEntity!, view, traits);
}

type Removal = (Trait | RelationPair | Identifier | IdentifierPair)[];

export function removeTraitsFromView(view: EntityView, traits: Removal) {
  if (traits.length !== 0) runCommand(view.ctx, applyRemove, view.ctx.worldEntity!, view, traits);
}

function applyDestroy(ctx: WorldContext, _world: Entity, view: EntityView) {
  const nodes = findWholeArchetypes(view);
  if (nodes !== null && destroyArchetypeEntities(ctx, nodes)) return;
  applyToMatches(view, applyDestroyEntity, undefined);
}

function applyAdd(ctx: WorldContext, _world: Entity, view: EntityView, traits: ConfigurableTrait[]) {
  const nodes = findWholeArchetypes(view);
  if (nodes !== null) {
    if (countArchetypeRows(nodes) === 0) return;
    if (addTraitsToArchetypes(ctx, nodes, traits)) return;
  }
  applyToMatches(view, applyAddTrait, traits);
}

function applyRemove(ctx: WorldContext, _world: Entity, view: EntityView, traits: Removal) {
  const nodes = findWholeArchetypes(view);
  if (nodes !== null && removeTraitsFromArchetypes(ctx, nodes, traits)) return;
  applyToMatches(view, applyRemoveTraits, traits);
}

/**
 * The iterator retains the starting order as the command changes its own matches. A cascade
 * may destroy a later match. Finish the rest even when one entity's hook throws.
 */
function applyToMatches<T>(
  view: EntityView,
  apply: (ctx: WorldContext, entity: Entity, traits: T) => void,
  traits: T
) {
  const ctx = view.ctx;
  let failure: { error: unknown } | undefined;
  for (const entity of view) {
    if (!isEntityAlive(ctx.entityIndex, entity)) continue;
    try {
      apply(ctx, entity, traits);
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}
