import { Global, R, system } from 'koota';
import { EulerOrder, quat } from 'math';
import { Time } from '../time/traits';
import { AutoRotate, Movement, Transform } from './traits';

export const updateMovement = system((world) => {
  world.query(Transform, Movement, R(Global(Time))).each(({ position }, movement, { delta }) => {
    const { velocity, force } = movement;
    const frames = delta * 60;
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
    vx += fx * frames;
    vy += fy * frames;
    vz += fz * frames;
    velocity.$0 = vx;
    velocity.$1 = vy;
    velocity.$2 = vz;

    if (fx * fx + fy * fy + fz * fz > 0.0001) {
      const decay = 0.95 ** frames;
      force.$0 = fx * decay;
      force.$1 = fy * decay;
      force.$2 = fz * decay;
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
  const rotation = quat.create();

  world.query(Transform, AutoRotate, R(Global(Time))).each((transform, spin, { delta }) => {
    spin.angle += delta * spin.speed;
    transform.quaternion.write(quat.fromEuler(rotation, [spin.angle, spin.angle, 0, EulerOrder.XYZ]));
  });
});
