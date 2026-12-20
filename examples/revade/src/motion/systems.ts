import { system } from 'koota';
import { EulerOrder, quat } from 'math';
import { Time } from '../time/traits';
import { AutoRotate, Movement, Transform } from './traits';

export const updateMovement = system((world) => {
  const { delta } = world.get(Time)!;

  world.query(Transform, Movement).each(({ position }, movement) => {
    const { velocity, force } = movement;
    let vx = velocity.$0;
    let vy = velocity.$1;
    let vz = velocity.$2;
    const speed = Math.hypot(vx, vy, vz);
    const limit = Math.max(0, movement.maxSpeed);
    if (speed > limit) {
      const scale = limit / speed;
      vx *= scale;
      vy *= scale;
      vz *= scale;
    }

    const fx = force.$0;
    const fy = force.$1;
    const fz = force.$2;
    vx += fx;
    vy += fy;
    vz += fz;
    velocity.$0 = vx;
    velocity.$1 = vy;
    velocity.$2 = vz;

    if (fx * fx + fy * fy + fz * fz > 0.0001) {
      force.$0 = fx * 0.95;
      force.$1 = fy * 0.95;
      force.$2 = fz * 0.95;
    } else {
      force.$0 = 0;
      force.$1 = 0;
      force.$2 = 0;
    }

    position.$0 += vx * delta;
    position.$1 += vy * delta;
    position.$2 += vz * delta;
  });
});

export const updateAutoRotate = system((world) => {
  const { delta } = world.get(Time)!;
  const rotation = quat.create();

  world.query(Transform, AutoRotate).each((transform, spin) => {
    spin.angle += delta * spin.speed;
    transform.quaternion.write(quat.fromEuler(rotation, [spin.angle, spin.angle, 0, EulerOrder.XYZ]));
  });
});
