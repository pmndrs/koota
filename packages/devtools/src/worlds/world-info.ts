import { $internal, type Entity, type World } from '@koota/core';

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
