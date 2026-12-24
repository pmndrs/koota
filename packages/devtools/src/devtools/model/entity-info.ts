import { $internal, type Entity, type IdentifierKey, type World, unpackEntity } from '@koota/core';

export interface EntityInfo {
  id: number;
  generation: number;
  worldId: number;
  isWorld: boolean;
  /** What an identifier calls it. */
  name: string | undefined;
  label: string;
}

/** The entity that carries the world's own traits, or null once the world is destroyed. */
export function getWorldEntity(world: World): Entity | null {
  return world[$internal].worldEntity;
}

export function isWorldDestroyed(world: World): boolean {
  return world[$internal].destroyed;
}

/** The name the world was declared with, when the koota Vite plugin supplied one. */
export function getWorldName(world: World): string {
  return world.meta?.name ?? `World ${world.id}`;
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
  const name = getEntityName(world, entity);

  return {
    id: entityId,
    generation,
    worldId: world.id,
    isWorld,
    name,
    label: isWorld ? getWorldName(world) : (name ?? `Entity ${entityId}`),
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
