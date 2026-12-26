import { $internal, type Entity, type Trait, unpackEntity, type World } from '@koota/core';
import { compareTraitNames } from '../traits/trait-info';

/** The entities that hold the same table traits, in rows that sit next to each other. */
export type Archetype = World[typeof $internal]['archetypes']['nodes'][number];

/** Every archetype of the world, the fullest first. */
export function readArchetypes(world: World): Archetype[] {
  const { archetypes, destroyed } = world[$internal];
  if (destroyed) return [];
  return [...archetypes.nodes].sort((a, b) => b.entities.length - a.entities.length);
}

export function readArchetypeCount(world: World): number {
  const { archetypes, destroyed } = world[$internal];
  return destroyed ? 0 : archetypes.nodes.length;
}

/** False once the archetype was emptied and dropped, or the world was reset. */
export function hasArchetype(world: World, archetype: Archetype): boolean {
  return world[$internal].archetypes.nodes.includes(archetype);
}

/** The one archetype a living entity is in. */
export function getEntityArchetype(world: World, entity: Entity): Archetype {
  const { entityId } = unpackEntity(entity);
  const { byId, rows } = world[$internal].archetypes;
  return byId[rows[entityId >>> 10][(entityId & 1023) << 1]];
}

/** An archetype has no name of its own, and one of its traits would pass for the trait. */
export function getArchetypeName({ id }: Archetype): string {
  return `Archetype ${id}`;
}

/** The traits that make the archetype. A sparse trait on one of its entities is not among them. */
export function getArchetypeTraits(archetype: Archetype): Trait[] {
  return archetype.instances.map((instance) => instance.trait).sort(compareTraitNames);
}
