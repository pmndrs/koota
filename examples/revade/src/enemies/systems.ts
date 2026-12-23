import { Global, R, system } from 'koota';
import { vec3 } from 'math';
import { random } from 'math/random';
import { Movement, Transform } from '../motion/traits';
import { IsPlayer } from '../player/traits';
import { SpatialIndex } from '../spatial/traits';
import { Time } from '../time/traits';
import { enemyActions } from './actions';
import { Avoidance, EnemySpawner, IsEnemy, Targeting } from './traits';

export const spawnEnemies = system((world) => {
  world.query(Global(EnemySpawner), R(Global(Time))).each((spawner, { delta }) => {
    if (world.query(IsEnemy).length >= spawner.max) return;
    spawner.accumulatedTime += delta;
    if (spawner.accumulatedTime >= spawner.interval) {
      spawner.accumulatedTime -= spawner.interval;
      enemyActions(world).spawn({
        target: world.queryFirst(IsPlayer),
        position: [random.float(Math.random, -50, 50), random.float(Math.random, -50, 50), 0],
      });
    }
  });
});

export const followTargets = system((world) => {
  const direction = vec3.create();
  const position = vec3.create();
  const velocity = vec3.create();
  world
    .query(IsEnemy, R(Transform, Global(Time)), Movement, Targeting('*'))
    .each((transform, { delta }, movement, target) => {
      const frames = delta * 60;
      const destination = target.get(Transform);
      if (!destination) return;
      vec3.subtract(direction, destination.position, transform.position.read(position));
      vec3.normalize(direction, direction);
      movement.velocity.read(velocity);
      vec3.scale(velocity, velocity, movement.damping ** frames);
      vec3.scaleAndAdd(velocity, velocity, direction, movement.thrust * frames);
      movement.velocity.write(velocity);
    });
});

export const avoidNeighbors = system((world) => {
  const towardNeighbors = vec3.create();
  const position = vec3.create();
  const velocity = vec3.create();
  world
    .query(R(Avoidance, Transform, Global(SpatialIndex, Time)), Movement)
    .each((avoidance, transform, index, { delta }, movement) => {
      transform.position.read(position);
      const nearby = index.getNearbyEntities(...position, avoidance.range, avoidance.neighbors);
      vec3.zero(towardNeighbors);
      for (const neighbor of nearby) {
        if (!neighbor.has(Avoidance)) continue;
        const other = neighbor.get(Transform)!.position;
        if (vec3.distance(other, position) <= avoidance.range) {
          vec3.add(towardNeighbors, towardNeighbors, other);
          vec3.subtract(towardNeighbors, towardNeighbors, position);
        }
      }
      vec3.normalize(towardNeighbors, towardNeighbors);
      movement.velocity.read(velocity);
      vec3.scaleAndAdd(velocity, velocity, towardNeighbors, -120 * delta);
      movement.velocity.write(velocity);
    });
});
