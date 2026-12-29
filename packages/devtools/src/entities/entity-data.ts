import {
  $internal,
  type Entity,
  type IdentifierKey,
  isOrderedTrait,
  type Machine,
  type Trait,
  type World,
} from '@koota/core';
import { getStateName } from '../traits/trait-info';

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

/** The key an identifier gives the entity. */
export function readKey(world: World, entity: Entity, trait: Trait): IdentifierKey | undefined {
  const { identifier } = trait[$internal];
  if (identifier === undefined || !world.has(entity)) return undefined;
  return world.targetFor(entity, identifier);
}

/** The key an identifier gives the entity, or the state its machine is in. */
export function readTerm(world: World, entity: Entity, trait: Trait): string | undefined {
  if (!world.has(entity)) return undefined;
  const { identifier, machine } = trait[$internal];
  if (identifier !== undefined) return readKey(world, entity, trait)?.toString();
  if (machine?.trait !== trait) return undefined;
  const state = (trait as unknown as Machine).current(world, entity);
  return state && getStateName(state);
}

export function readValue(world: World, entity: Entity, trait: Trait): unknown {
  return world.has(entity) ? world.get(entity, trait) : undefined;
}

type Owners = ReadonlyMap<IdentifierKey, unknown>;

/** Any key in use. The keys of a scoped identifier are kept apart for each target. */
function findKey(owners?: Owners, scopes?: ReadonlyMap<Entity, Owners>): IdentifierKey | undefined {
  for (const key of owners?.keys() ?? []) return key;
  for (const scope of scopes?.values() ?? []) for (const key of scope.keys()) return key;
}

/**
 * Keys carry no type at runtime, so typed text becomes a number only when the identifier already
 * uses numbers.
 */
export function parseKey(world: World, trait: Trait, text: string): IdentifierKey {
  const index = world[$internal].traitInstances[trait.id]?.identifier;
  const isNumeric = typeof findKey(index?.owners, index?.scopes) === 'number';
  return isNumeric && Number.isFinite(Number(text)) ? Number(text) : text;
}
