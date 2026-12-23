import {
  $internal,
  type Entity,
  IsExcluded,
  type Trait,
  unpackEntity,
  type World,
} from '@koota/core';
import { getWorldEntity } from './entity-info';
import { compareTraitNames, getTraitName, getTraitType, isMachineState } from './trait-info';

/** The entities that hold the same table traits, in rows that sit next to each other. */
export type Archetype = World[typeof $internal]['archetypes']['nodes'][number];

/** Every archetype of the world, the fullest first. */
export function readArchetypes(world: World): Archetype[] {
  const { archetypes, destroyed } = world[$internal];
  if (destroyed) return [];
  return [...archetypes.nodes].sort((a, b) => b.entities.length - a.entities.length);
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

/** The traits that make the archetype. A sparse trait on one of its entities is not among them. */
export function getArchetypeTraits(archetype: Archetype): Trait[] {
  return archetype.instances.map((instance) => instance.trait).sort(compareTraitNames);
}

/** Tags read like type names ("Player", "Bullet"). A state comes and goes, so it says the least. */
function rank(trait: Trait): number {
  if (isMachineState(trait) || trait === IsExcluded) return 2;
  return getTraitType(trait) === 'tag' ? 0 : 1;
}

/** Archetypes have no name of their own, so the trait that says the most stands for the rest. */
export function getArchetypeName(world: World, archetype: Archetype) {
  const traits = getArchetypeTraits(archetype).sort((a, b) => rank(a) - rank(b));
  const title = traits.map(getTraitName).join(', ');
  const worldEntity = getWorldEntity(world);

  if (worldEntity !== null && getEntityArchetype(world, worldEntity) === archetype) {
    return { label: 'World', others: 0, title };
  }
  if (traits.length === 0) return { label: 'No table traits', others: 0, title };
  return { label: getTraitName(traits[0]), others: traits.length - 1, title };
}
