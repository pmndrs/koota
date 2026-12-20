import { createActions, type Entity } from 'koota';
import { quat, vec3, type Const, type Quat, type Vec3 } from 'math';
import { Transform } from '../motion/traits';
import { Bullet, FiredBy } from './traits';

export const bulletActions = createActions((world) => ({
  spawn: (position: Const<Vec3>, rotation: Const<Quat>, owner?: Entity) => {
    const bullet = world.spawn(
      Transform({ position: vec3.clone(position), quaternion: quat.clone(rotation) }),
      Bullet({ direction: vec3.transformQuat(vec3.create(), [0, 1, 0], rotation) })
    );
    if (owner !== undefined) bullet.add(FiredBy(owner));
    return bullet;
  },
}));
