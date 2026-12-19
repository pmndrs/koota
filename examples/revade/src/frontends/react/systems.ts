import { R, system } from 'koota';
import { Transform } from '../../motion/traits';
import { SceneObject } from './traits';

export const syncThreeTransforms = system((world) => {
  world.query(R(Transform, SceneObject)).each(({ position, quaternion }, object) => {
    object.position.set(position.$0, position.$1, position.$2);
    object.quaternion.set(quaternion.$0, quaternion.$1, quaternion.$2, quaternion.$3);
  });
});
