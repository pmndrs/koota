import { $internal, type Entity, type IdentifierKey, type World, unpackEntity } from '@koota/core';
import { getWorldEntity, getWorldName } from '../worlds/world-info';

export interface EntityInfo {
  id: number;
  generation: number;
  worldId: number;
  isWorld: boolean;
  label: string;
}

/**
 * The key an identifier gives the entity. Only a string is a name, since a number is an id of
 * another kind. With several to choose from, the identifier that was defined first names it.
 */
function getEntityName(world: World, entity: Entity): string | undefined {
  if (!world.has(entity)) return undefined;
  let name: string | undefined;
  let first = Infinity;
  for (const trait of world.traits) {
    const { identifier } = trait[$internal];
    if (identifier === undefined || trait.id > first) continue;
    const key: IdentifierKey | undefined = world.targetFor(entity, identifier);
    if (typeof key !== 'string' || key === '') continue;
    name = key;
    first = trait.id;
  }
  return name;
}

export function getEntityInfo(world: World, entity: Entity): EntityInfo {
  const { entityId, generation } = unpackEntity(entity);
  const isWorld = entity === getWorldEntity(world);

  return {
    id: entityId,
    generation,
    worldId: world.id,
    isWorld,
    label: isWorld ? getWorldName(world) : (getEntityName(world, entity) ?? `Entity ${entityId}`),
  };
}

/** The entities with the text in their name or id. */
export function searchEntities(world: World, entities: Entity[], text: string): Entity[] {
  const search = text.trim().toLowerCase();
  if (search === '') return entities;
  return entities.filter((entity) => {
    const { label, id } = getEntityInfo(world, entity);
    return `${label} Entity ${id}`.toLowerCase().includes(search);
  });
}
