import { R, type TraitRecord, type World } from 'koota';
import type { Object3D } from 'three';
import { Transform } from '../../motion/traits';
import { SceneObject } from './traits';

export function syncThreeTransforms(world: World) {
  world.query(R(Transform, SceneObject)).each(({ position, quaternion }, object) => {
    object.position.set(position.$0, position.$1, position.$2);
    object.quaternion.set(quaternion.$0, quaternion.$1, quaternion.$2, quaternion.$3);
  });
}

export function syncTransform(transform: TraitRecord<typeof Transform>, object: Object3D) {
  object.position.fromArray(transform.position);
  object.quaternion.fromArray(transform.quaternion);
}
