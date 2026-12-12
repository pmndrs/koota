import { R, type TraitRecord, type World } from 'koota';
import type { Object3D } from 'three';
import { Transform } from '../../motion/traits';
import { SceneObject } from './traits';

export function syncThreeTransforms(world: World) {
  world.query(R(Transform, SceneObject)).eachRow((transform, objects, row) => {
    const object = objects[row];
    const p = row * 3;
    object.position.set(transform.position[p], transform.position[p + 1], transform.position[p + 2]);
    const q = row * 4;
    object.quaternion.set(
      transform.quaternion[q],
      transform.quaternion[q + 1],
      transform.quaternion[q + 2],
      transform.quaternion[q + 3]
    );
  });
}

export function syncTransform(transform: TraitRecord<typeof Transform>, object: Object3D) {
  object.position.fromArray(transform.position);
  object.quaternion.fromArray(transform.quaternion);
}
