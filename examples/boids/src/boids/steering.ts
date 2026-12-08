import { R, type World } from 'koota';
import { vec3 } from 'math';
import { flockSettings } from './config';
import { Acceleration, FlockBounds, NeighborOf, Position, Velocity } from './traits';

export function applyCohesion(world: World) {
  const center = vec3.create();
  const neighborPosition = Position.record();
  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors) => {
      vec3.zero(center);
      for (const neighbor of neighbors) {
        vec3.add(center, center, neighbor.get(Position, neighborPosition)!.value);
      }
      vec3.scale(center, center, 1 / neighbors.length);
      vec3.subtract(center, center, position);
      vec3.scaleAndAdd(acceleration, acceleration, center, flockSettings.cohesion);
    });
}

export function applySeparation(world: World) {
  const offset = vec3.create();
  const neighborPosition = Position.record();
  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors) => {
      const strength = flockSettings.separation / neighbors.length;
      for (const neighbor of neighbors) {
        vec3.subtract(offset, position, neighbor.get(Position, neighborPosition)!.value);
        const distanceSquared = vec3.squaredLength(offset);
        if (distanceSquared > 0) {
          vec3.scaleAndAdd(acceleration, acceleration, offset, strength / distanceSquared);
        }
      }
    });
}

export function applyAlignment(world: World) {
  const mean = vec3.create();
  const neighborVelocity = Velocity.record();
  world
    .query(Acceleration, R(Velocity), NeighborOf('*'))
    .each(({ value: acceleration }, { value: velocity }, neighbors) => {
      vec3.zero(mean);
      for (const neighbor of neighbors) {
        vec3.add(mean, mean, neighbor.get(Velocity, neighborVelocity)!.value);
      }
      vec3.scale(mean, mean, 1 / neighbors.length);
      vec3.subtract(mean, mean, velocity);
      vec3.scaleAndAdd(acceleration, acceleration, mean, flockSettings.alignment);
    });
}

export function avoidEdges(world: World) {
  const { radius } = world.get(FlockBounds)!;
  world.query(Acceleration, R(Position)).each(({ value: acceleration }, { value: position }) => {
    const distance = vec3.length(position);
    if (distance <= radius) return;
    const strength = flockSettings.edgeStrength * (1 + (distance - radius) * 0.5);
    vec3.scaleAndAdd(acceleration, acceleration, position, -strength / distance);
  });
}
