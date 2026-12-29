import { $internal, type Entity, getEntityId, type Trait, type World } from '@koota/core';
import { readArchetypeId } from '@koota/core/src/archetype/entity-rows';
import { compareTraitNames } from '../traits/trait-info';

/** The entities that hold the same table traits, in rows that sit next to each other. */
export type Archetype = World[typeof $internal]['archetypes']['nodes'][number];

/**
 * The archetypes that have held an entity, the fullest first. Koota also has some without a table. It
 * reaches a new archetype one trait at a time, and these are the steps on the way.
 */
export function readArchetypes(world: World): Archetype[] {
  const { archetypes, destroyed } = world[$internal];
  if (destroyed) return [];
  return archetypes.nodes
    .filter(({ capacity }) => capacity > 0)
    .sort((a, b) => b.entities.length - a.entities.length);
}

/** How many of them there are, which the tab reads all the time. */
export function readArchetypeCount(world: World): number {
  const { archetypes, destroyed } = world[$internal];
  if (destroyed) return 0;
  let count = 0;
  for (const { capacity } of archetypes.nodes) if (capacity > 0) count++;
  return count;
}

/** False once the archetype was emptied and dropped, or the world was reset. */
export function hasArchetype(world: World, archetype: Archetype): boolean {
  return world[$internal].archetypes.nodes.includes(archetype);
}

/** The one archetype a living entity is in. */
export function getEntityArchetype(world: World, entity: Entity): Archetype {
  const { byId, rows } = world[$internal].archetypes;
  return byId[readArchetypeId(rows, getEntityId(entity))];
}

/** How many of the entities are in each archetype that any of them is in. */
export function countByArchetype(world: World, entities: Entity[]): Map<Archetype, number> {
  const counts = new Map<Archetype, number>();
  for (const entity of entities) {
    const archetype = getEntityArchetype(world, entity);
    counts.set(archetype, (counts.get(archetype) ?? 0) + 1);
  }
  return counts;
}

/** An archetype has no name of its own, and one of its traits would pass for the trait. */
export function getArchetypeName({ id }: Archetype): string {
  return `Archetype ${id}`;
}

/** The traits that make the archetype. A sparse trait on one of its entities is not among them. */
export function getArchetypeTraits(archetype: Archetype): Trait[] {
  return archetype.instances.map((instance) => instance.trait).sort(compareTraitNames);
}

/** Another number once a row of any of them has come or gone. */
export function readRowsVersion(archetypes: readonly Archetype[]): number {
  return archetypes.reduce((sum, { version }) => sum + version, archetypes.length);
}
