import { Global, R, Self, system } from 'koota';
import { vec3 } from 'math';
import { random } from 'math/random';
import { Bullet } from '../bullets/traits';
import { IsEnemy } from '../enemies/traits';
import { Movement, Transform } from '../motion/traits';
import { IsPlayer } from '../player/traits';
import { SpatialIndex } from '../spatial/traits';
import { Time } from '../time/traits';
import { Explosion, IsDying, IsShieldVisible, Shield } from './traits';

export const pushEnemies = system((world) => {
  const direction = vec3.create();
  const position = vec3.create();
  const velocity = vec3.create();
  world
    .query(IsPlayer, R(Transform, Movement, Global(SpatialIndex, Time)), Self)
    .each((transform, pushing, index, { delta }, player) => {
      transform.position.read(position);
      pushing.velocity.read(velocity);
      const nearby = index.getNearbyEntities(...position, 2);
      let hit = false;
      for (const enemy of nearby) {
        if (!enemy.has(IsEnemy)) continue;
        const other = enemy.get(Transform)!.position;
        if (vec3.distance(other, position) > 2) continue;
        hit = true;
        const movement = enemy.get(Movement);
        if (!movement) continue;
        vec3.subtract(direction, other, position);
        vec3.normalize(direction, direction);
        vec3.scaleAndAdd(
          movement.force,
          movement.force,
          direction,
          vec3.length(velocity) * 6 * delta
        );
        enemy.set(Movement, { force: movement.force });
      }
      if (hit) player.upsert(Shield, { age: 0 });
    });
});

export const hitEnemies = system((world) => {
  const position = vec3.create();
  world
    .query(Bullet, Transform)
    .select(R(Transform, Global(SpatialIndex)), Self)
    .each((transform, index, bullet) => {
      transform.position.read(position);
      const nearby = index.getNearbyEntities(...position, 2);
      const enemy = nearby.find(
        (entity) =>
          entity.has(IsEnemy) && vec3.distance(entity.get(Transform)!.position, position) < 1
      );
      if (enemy !== undefined) {
        enemy.add(IsDying);
        bullet.add(IsDying);
      }
    });
});

export const explodeDyingEnemies = system((world) => {
  world.query(IsDying, IsEnemy, R(Transform)).each((transform) => {
    world.spawn(
      Explosion({ count: random.int(Math.random, 12, 19) }),
      Transform({ position: transform.position.read() })
    );
  });
});

export const destroyDying = system((world) => {
  world.query(IsDying).destroy('all');
});

export const tickShields = system((world) => {
  world.query(Shield, R(Global(Time)), Self).each((shield, { delta }, entity) => {
    shield.age += delta;
    if (shield.age >= shield.duration) entity.remove(Shield, IsShieldVisible);
    else if (Math.sin(shield.age * 8 * Math.PI) > 0) entity.add(IsShieldVisible);
    else entity.remove(IsShieldVisible);
  });
});

export const tickExplosions = system((world) => {
  world.query(Explosion, R(Global(Time)), Self).each((explosion, { delta }, entity) => {
    explosion.age += delta;
    if (explosion.age >= explosion.duration) entity.destroy();
  });
});
