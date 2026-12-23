import { $internal, type Entity, type World, unpackEntity } from '@koota/core';

export interface EntityInfo {
  id: number;
  generation: number;
  worldId: number;
  isWorld: boolean;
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

export function getEntityInfo(world: World, entity: Entity): EntityInfo {
  const { entityId, generation } = unpackEntity(entity);
  const isWorld = entity === getWorldEntity(world);

  return {
    id: entityId,
    generation,
    worldId: world.id,
    isWorld,
    label: isWorld ? getWorldName(world) : `Entity ${entityId}`,
  };
}

export function matchesEntityFilter(info: EntityInfo, filter: string): boolean {
  return info.label.toLowerCase().includes(filter.toLowerCase());
}
