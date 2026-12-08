import { Global, R, type World } from 'koota';
import { vec3 } from 'math';
import { Transform } from '../motion/traits';
import { Time } from '../time/traits';
import { Bullet } from './traits';

export function updateBullets(world: World) {
  world.query(Bullet, Transform, R(Global(Time))).each((bullet, transform, { delta }, entity) => {
    vec3.scaleAndAdd(transform.position, transform.position, bullet.direction, bullet.speed * delta);
    bullet.age += delta;
    if (bullet.age >= bullet.lifetime) entity.destroy();
  });
}
