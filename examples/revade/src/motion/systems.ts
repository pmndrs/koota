import { Global, R, type World } from 'koota';
import { EulerOrder, quat, vec3 } from 'math';
import { Time } from '../time/traits';
import { AutoRotate, Movement, Transform } from './traits';

export function updateMovement(world: World) {
  world
    .query(Transform, Movement, R(Global(Time)))
    .each((transform, { velocity, maxSpeed, force }, { delta }) => {
      const speed = vec3.length(velocity);
      const limit = Math.max(0, maxSpeed);
      if (speed > limit) vec3.scale(velocity, velocity, limit / speed);
      vec3.add(velocity, velocity, force);
      if (vec3.squaredLength(force) > 0.0001) vec3.scale(force, force, 0.95);
      else vec3.zero(force);
      vec3.scaleAndAdd(transform.position, transform.position, velocity, delta);
    });
}

export function updateAutoRotate(world: World) {
  world.query(Transform, AutoRotate, R(Global(Time))).each((transform, spin, { delta }) => {
    spin.angle += delta * spin.speed;
    quat.fromEuler(transform.quaternion, [spin.angle, spin.angle, 0, EulerOrder.XYZ]);
  });
}
