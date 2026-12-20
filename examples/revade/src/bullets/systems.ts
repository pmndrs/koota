import { Global, R, Self, system } from 'koota';
import { vec3 } from 'math';
import { Transform } from '../motion/traits';
import { Time } from '../time/traits';
import { Bullet } from './traits';

export const updateBullets = system((world) => {
  const position = vec3.create();
  const direction = vec3.create();
  world
    .query(Bullet, Transform, R(Global(Time)), Self)
    .each((bullet, transform, { delta }, entity) => {
      transform.position.read(position);
      vec3.scaleAndAdd(position, position, bullet.direction.read(direction), bullet.speed * delta);
      transform.position.write(position);
      bullet.age += delta;
      if (bullet.age >= bullet.lifetime) entity.destroy();
    });
});
