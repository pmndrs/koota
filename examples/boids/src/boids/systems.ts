import type { World } from 'koota';
import { vec3 } from 'math';
import { Time } from '../time/traits';
import { flockSettings } from './config';
import { Acceleration, NeighborOf, Position, Velocity } from './traits';

export function updateNeighbors(world: World) {
  const { neighborRadius, maxNeighbors } = flockSettings;
  const boids = world.query(Position, Velocity).map((entity) => ({
    entity,
    position: entity.get(Position)!.value,
  }));

  // Rebuild the relations each step so flocking exercises relation creation and removal.
  for (const boid of boids) {
    boid.entity.remove(NeighborOf('*'));
    let count = 0;
    for (const other of boids) {
      if (boid === other) continue;
      if (vec3.squaredDistance(boid.position, other.position) >= neighborRadius ** 2) continue;
      boid.entity.add(NeighborOf(other.entity));
      count++;
      if (count >= maxNeighbors) break;
    }
  }
}

export function moveBoids(world: World) {
  const { delta } = world.get(Time)!;
  const { minSpeed, maxSpeed } = flockSettings;
  world
    .query(Position, Velocity, Acceleration)
    .each(({ value: position }, { value: velocity }, { value: acceleration }) => {
      vec3.scaleAndAdd(velocity, velocity, acceleration, delta);
      vec3.zero(acceleration);
      const speed = vec3.length(velocity);
      if (speed > 0) {
        const clampedSpeed = Math.min(maxSpeed, Math.max(minSpeed, speed));
        vec3.scale(velocity, velocity, clampedSpeed / speed);
      }
      vec3.scaleAndAdd(position, position, velocity, delta);
    });
}
