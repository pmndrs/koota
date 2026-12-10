import { R, type TraitRecord, type World } from 'koota';
import type { Object3D } from 'three';
import { Transform } from '../../motion/traits';
import { SceneObject } from './traits';

export function syncThreeTransforms(world: World) {
  world.query(R(Transform, SceneObject)).each(syncTransform);
}

export function syncTransform(transform: TraitRecord<typeof Transform>, object: Object3D) {
  object.position.fromArray(transform.position);
  object.quaternion.fromArray(transform.quaternion);
}
