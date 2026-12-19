import { R, Self, system } from 'koota';
import { quat, vec3 } from 'math';
import { bulletActions } from '../bullets/actions';
import { Controls } from '../input/traits';
import { Movement, Transform } from '../motion/traits';
import { Time } from '../time/traits';
import { Gun, IsPlayer } from './traits';

export const steerPlayer = system((world) => {
  const { x, y } = world.get(Controls)!;
  const { delta } = world.get(Time)!;
  const input = vec3.fromValues(x, y, 0);
  const direction = vec3.create();
  const velocity = vec3.create();
  const rotation = quat.create();
  world.query(IsPlayer, Transform, Movement).each((transform, movement) => {
    movement.velocity.read(velocity);
    vec3.scaleAndAdd(velocity, velocity, input, movement.thrust * delta * 100);
    if (vec3.squaredLength(velocity) === 0) quat.identity(rotation);
    else quat.rotationTo(rotation, [0, 1, 0], vec3.normalize(direction, velocity));
    transform.quaternion.write(rotation);
    if (x === 0 && y === 0) vec3.scale(velocity, velocity, movement.damping);
    movement.velocity.write(velocity);
  });
});

export const firePlayerGun = system((world) => {
  const { firing } = world.get(Controls)!;
  const { delta } = world.get(Time)!;
  const { spawn } = bulletActions(world);
  world.query(IsPlayer, Gun, R(Transform), Self).each((gun, transform, player) => {
    gun.cooldown = Math.max(0, gun.cooldown - delta);
    if (firing && gun.cooldown === 0) {
      spawn(transform.position.read(), transform.quaternion.read(), player);
      gun.cooldown = 0.15;
    }
  });
});
