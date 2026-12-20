import type { Entity, World } from 'koota';
import type { Object3D } from 'three';
import { Ref } from './traits';

// Capture the mounted object and release it when React detaches the ref.
export function captureRef(world: World, entity: Entity, ref = Ref) {
  return (object: Object3D | null) => {
    if (!object || !world.has(entity)) return;

    world.upsert(entity, ref, object);

    return () => {
      if (world.has(entity) && world.get(entity, ref) === object) world.remove(entity, ref);
    };
  };
}
