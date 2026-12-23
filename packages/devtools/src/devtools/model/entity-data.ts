import {
  $internal,
  type Entity,
  type IdentifierKey,
  isOrderedTrait,
  type Machine,
  type Trait,
  type World,
} from '@koota/core';
import { getStateName } from './trait-info';

/**
 * What one trait holds on one entity. The panel can be a refresh behind the app, so every read
 * allows for an entity that is already gone. Entities of an isolated world carry no methods, so
 * everything goes through the world.
 */

/** The entities a trait leads to: the targets of a relation or the members of an ordered view. */
export function readLinkedEntities(world: World, entity: Entity, trait: Trait): Entity[] {
  if (!world.has(entity)) return [];
  const { relation } = trait[$internal];
  if (relation !== null) return world.targetsFor(entity, relation);
  if (isOrderedTrait(trait)) return [...(world.get(entity, trait)?.toArray() ?? [])];
  return [];
}

/** The key an identifier gives the entity, or the state its machine is in. */
export function readTerm(world: World, entity: Entity, trait: Trait): string | undefined {
  if (!world.has(entity)) return undefined;
  const { identifier, machine } = trait[$internal];
  if (identifier !== undefined) {
    const key: IdentifierKey | undefined = world.targetFor(entity, identifier);
    return key === undefined ? undefined : String(key);
  }
  if (machine?.trait !== trait) return undefined;
  const state = (trait as unknown as Machine).current(world, entity);
  return state && getStateName(state);
}

export function readValue(world: World, entity: Entity, trait: Trait): unknown {
  return world.has(entity) ? world.get(entity, trait) : undefined;
}

/**
 * Keys carry no type at runtime, so typed text becomes a number only when the identifier already
 * uses numbers.
 */
export function parseKey(world: World, trait: Trait, text: string): IdentifierKey {
  const owners = world[$internal].traitInstances[trait.id]?.identifier?.owners;
  const isNumeric = typeof owners?.keys().next().value === 'number';
  return isNumeric && Number.isFinite(Number(text)) ? Number(text) : text;
}

/** Removes a trait with everything it holds, such as each target of a relation. */
export function removeTrait(world: World, entity: Entity, trait: Trait) {
  if (!world.has(entity)) return;
  const { relation, identifier } = trait[$internal];
  if (relation !== null) world.remove(entity, relation('*'));
  else world.remove(entity, identifier ?? trait);
}
