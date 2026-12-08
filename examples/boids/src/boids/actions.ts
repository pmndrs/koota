import { createActions } from 'koota';
import { vec3 } from 'math';
import { random } from 'math/random';
import { BOID_COUNT } from './config';
import { Acceleration, Position, Velocity } from './traits';

function randomDirection(magnitude: number) {
  const direction = random.vec3(vec3.create(), Math.random);
  return vec3.scale(direction, direction, magnitude);
}

export const boidActions = createActions((world) => {
  function spawn(position = randomDirection(Math.random() * 100), velocity = randomDirection(5)) {
    return world.spawn(Position({ value: position }), Velocity({ value: velocity }), Acceleration);
  }

  return {
    spawn,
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
