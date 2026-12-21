import { Global, R, Self, system } from 'koota';
import { quat, vec3 } from 'math';
import { bulletActions } from '../bullets/actions';
import { Controls } from '../input/traits';
import { Movement, Transform } from '../motion/traits';
import { Time } from '../time/traits';
import { Gun, IsPlayer } from './traits';

export const steerPlayer = system((world) => {
  const input = vec3.create();
  const direction = vec3.create();
  const velocity = vec3.create();
  const rotation = quat.create();
  world
    .query(IsPlayer, Transform, Movement, R(Global(Controls, Time)))
    .each((transform, movement, { x, y }, { delta }) => {
      vec3.set(input, x, y, 0);
      movement.velocity.read(velocity);
      vec3.scaleAndAdd(velocity, velocity, input, movement.thrust * delta * 100);
      if (vec3.squaredLength(velocity) === 0) quat.identity(rotation);
      else quat.rotationTo(rotation, [0, 1, 0], vec3.normalize(direction, velocity));
      transform.quaternion.write(rotation);
      if (x === 0 && y === 0) vec3.scale(velocity, velocity, movement.damping ** (delta * 60));
      movement.velocity.write(velocity);
    });
});

export const firePlayerGun = system((world) => {
  const { spawn } = bulletActions(world);
  world
    .query(IsPlayer, Gun, R(Transform, Global(Controls, Time)), Self)
    .each((gun, transform, { firing }, { delta }, player) => {
      gun.cooldown = Math.max(0, gun.cooldown - delta);
      if (firing && gun.cooldown === 0) {
        spawn(transform.position.read(), transform.quaternion.read(), player);
        gun.cooldown = 0.15;
      }
    });
});
