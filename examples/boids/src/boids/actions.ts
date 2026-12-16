import { createActions } from 'koota';
import { vec3 } from 'math';
import { random } from 'math/random';
import { BOID_COUNT, flockSettings } from './config';
import { Acceleration, FlockBounds, Position, Velocity } from './traits';

function randomDirection(magnitude: number) {
  const direction = random.vec3(vec3.create(), Math.random);
  return vec3.scale(direction, direction, magnitude);
}

export const boidActions = createActions((world) => {
  function spawn(
    position = randomDirection(
      Math.cbrt(Math.random()) * Math.min(100, world.get(FlockBounds)!.radius * 0.85)
    ),
    velocity = randomDirection(flockSettings.minSpeed)
  ) {
    return world.spawn(Position({ value: position }), Velocity({ value: velocity }), Acceleration);
  }

  return {
    spawn,
    setCount: (count: number) => {
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new RangeError('Boid count must be a non-negative integer');
      }
      const boids = world.query(Position, Velocity);
      if (count < boids.length) {
        world.defer(() => {
          for (const [table, offset] of boids.select().tables()) {
            const keep = count - offset;
            if (keep <= 0) table.destroyAll();
            else if (keep < table.count) table.destroy(table.count - keep);
          }
        });
      } else {
        for (let i = boids.length; i < count; i++) spawn();
      }
    },
    initialize() {
      for (let i = 0; i < BOID_COUNT; i++) spawn();
    },
    destroyRandom() {
      const boids = world.query(Position, Velocity).toArray();
      boids[Math.floor(Math.random() * boids.length)]?.destroy();
    },
    destroyAll() {
      world.query(Position, Velocity).destroyAll();
    },
  };
});
