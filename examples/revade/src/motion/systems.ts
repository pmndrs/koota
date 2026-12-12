import type { World } from 'koota';
import { EulerOrder, quat } from 'math';
import { Time } from '../time/traits';
import { AutoRotate, Movement, Transform } from './traits';

export function updateMovement(world: World) {
  const { delta } = world.get(Time)!;

  world.query(Transform, Movement).eachRow((transform, movement, row) => {
    const i = row * 3;
    let vx = movement.velocity[i];
    let vy = movement.velocity[i + 1];
    let vz = movement.velocity[i + 2];
    const speed = Math.hypot(vx, vy, vz);
    const limit = Math.max(0, movement.maxSpeed[row]);
    if (speed > limit) {
      const scale = limit / speed;
      vx *= scale;
      vy *= scale;
      vz *= scale;
    }

    const fx = movement.force[i];
    const fy = movement.force[i + 1];
    const fz = movement.force[i + 2];
    vx += fx;
    vy += fy;
    vz += fz;
    movement.velocity[i] = vx;
    movement.velocity[i + 1] = vy;
    movement.velocity[i + 2] = vz;

    if (fx * fx + fy * fy + fz * fz > 0.0001) {
      movement.force[i] = fx * 0.95;
      movement.force[i + 1] = fy * 0.95;
      movement.force[i + 2] = fz * 0.95;
    } else {
      movement.force[i] = 0;
      movement.force[i + 1] = 0;
      movement.force[i + 2] = 0;
    }

    transform.position[i] += vx * delta;
    transform.position[i + 1] += vy * delta;
    transform.position[i + 2] += vz * delta;
  });
}

export function updateAutoRotate(world: World) {
  const { delta } = world.get(Time)!;
  const rotation = quat.create();

  world.query(Transform, AutoRotate).eachRow((transform, spin, row) => {
    const angle = spin.angle[row] + delta * spin.speed[row];
    spin.angle[row] = angle;
    quat.fromEuler(rotation, [angle, angle, 0, EulerOrder.XYZ]);
    const q = row * 4;
    transform.quaternion[q] = rotation[0];
    transform.quaternion[q + 1] = rotation[1];
    transform.quaternion[q + 2] = rotation[2];
    transform.quaternion[q + 3] = rotation[3];
  });
}
