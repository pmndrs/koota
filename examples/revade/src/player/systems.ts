import { R, type World } from 'koota';
import { quat, vec3 } from 'math';
import { bulletActions } from '../bullets/actions';
import { Controls } from '../input/traits';
import { Movement, Transform } from '../motion/traits';
import { Time } from '../time/traits';
import { Gun, IsPlayer } from './traits';

export function steerPlayer(world: World) {
  const { x, y } = world.get(Controls)!;
  const { delta } = world.get(Time)!;
  const input = vec3.fromValues(x, y, 0);
  const direction = vec3.create();
  world.query(IsPlayer, Transform, Movement).each((transform, { velocity, thrust, damping }) => {
    vec3.scaleAndAdd(velocity, velocity, input, thrust * delta * 100);
    if (vec3.squaredLength(velocity) === 0) quat.identity(transform.quaternion);
    else quat.rotationTo(transform.quaternion, [0, 1, 0], vec3.normalize(direction, velocity));
    if (x === 0 && y === 0) vec3.scale(velocity, velocity, damping);
  });
}

export function firePlayerGun(world: World) {
  const { firing } = world.get(Controls)!;
  const { delta } = world.get(Time)!;
  const { spawn } = bulletActions(world);
  world.query(IsPlayer, Gun, R(Transform)).each((gun, transform, player) => {
    gun.cooldown = Math.max(0, gun.cooldown - delta);
    if (firing && gun.cooldown === 0) {
      spawn(transform.position, transform.quaternion, player);
      gun.cooldown = 0.15;
    }
  });
}
