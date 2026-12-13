import type { Archetype } from '../archetype/types';
import { destroyEntities } from '../entity/destroy';
import { destroyArchetypeEntities } from '../entity/destroy-batch';
import type { Identifier, IdentifierPair } from '../identifier/types';
import type { RelationPair } from '../relation/types';
import { addTraitsToArchetypes, addTraitsToEntities } from '../trait/add';
import { removeTraitsFromArchetypes, removeTraitsFromEntities } from '../trait/remove';
import type { ConfigurableTrait, Trait } from '../trait/types';
import type { EntityView } from '../view/entity-view';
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

export function destroyViewEntities(view: EntityView) {
  const nodes = findWholeArchetypes(view);
  if (nodes === null || !destroyArchetypeEntities(view.ctx, nodes)) {
    destroyEntities(view.ctx, view.toArray());
  }
}

export function addTraitsToView(view: EntityView, traits: ConfigurableTrait[]) {
  const nodes = findWholeArchetypes(view);
  if (nodes === null || !addTraitsToArchetypes(view.ctx, nodes, traits)) {
    addTraitsToEntities(view.ctx, view.toArray(), traits);
  }
}

export function removeTraitsFromView(
  view: EntityView,
  traits: (Trait | RelationPair | Identifier | IdentifierPair)[]
) {
  const nodes = findWholeArchetypes(view);
  if (nodes === null || !removeTraitsFromArchetypes(view.ctx, nodes, traits)) {
    removeTraitsFromEntities(view.ctx, view.toArray(), traits);
  }
}
