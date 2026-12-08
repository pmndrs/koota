import { Global, R, type Entity, type World } from 'koota';
import { vec3 } from 'math';
import { Time } from '../time/traits';
import { flockSettings } from './config';
import { Acceleration, FlockBounds, NeighborOf, Position, Velocity } from './traits';

export function updateNeighbors(world: World) {
  const { neighborRadius, maxNeighbors } = flockSettings;

  const positions = world.query(Position, Velocity).select(Position);
  const cellSize = neighborRadius || 1;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  const boids = positions.map((entity) => {
    const { value: position } = positions.get(entity);
    const cellX = Math.floor(position[0] / cellSize);
    const cellY = Math.floor(position[1] / cellSize);
    minX = Math.min(minX, cellX);
    maxX = Math.max(maxX, cellX);
    minY = Math.min(minY, cellY);
    return { entity, position, cellX, cellY };
  });

  // Leave a one-cell border so each boid can reach the eight adjacent XY cells.
  const width = maxX - minX + 3;
  const cellIndex = (x: number, y: number) => (y - minY + 1) * width + (x - minX + 1);
  const grid: (typeof boids)[] = [];
  // Fill each bucket in query order so the neighbor limit preserves that order.
  for (const boid of boids) {
    const center = cellIndex(boid.cellX, boid.cellY);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        (grid[center + dy * width + dx] ??= []).push(boid);
      }
    }
  }

  const next: Entity[] = [];
  for (const boid of boids) {
    next.length = 0;
    for (const other of grid[cellIndex(boid.cellX, boid.cellY)]) {
      if (next.length >= maxNeighbors) break;
      if (boid === other) continue;
      if (vec3.squaredDistance(boid.position, other.position) >= neighborRadius ** 2) continue;
      next.push(other.entity);
    }

    const previous = boid.entity.targetsFor(NeighborOf);
    for (const target of previous) {
      if (!next.includes(target)) boid.entity.remove(NeighborOf(target));
    }
    for (const target of next) {
      if (!previous.includes(target)) boid.entity.add(NeighborOf(target));
    }
  }
}

export function applyCohesion(world: World) {
  const positions = world.query(Position);
  const center = vec3.create();
  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors) => {
      vec3.zero(center);
      const neighborPosition = Position.record();
      for (const neighbor of neighbors) {
        vec3.add(center, center, positions.get(neighbor, neighborPosition).value);
      }
      vec3.scale(center, center, 1 / neighbors.length);
      vec3.subtract(center, center, position);
      vec3.scaleAndAdd(acceleration, acceleration, center, flockSettings.cohesion);
    });
}

export function applySeparation(world: World) {
  const positions = world.query(Position);
  const offset = vec3.create();
  world
    .query(Acceleration, R(Position), NeighborOf('*'))
    .each(({ value: acceleration }, { value: position }, neighbors, entity) => {
      const strength = flockSettings.separation / neighbors.length;
      const neighborPosition = Position.record();
      for (const neighbor of neighbors) {
        vec3.subtract(offset, position, positions.get(neighbor, neighborPosition).value);
        const distanceSquared = vec3.squaredLength(offset);
        if (distanceSquared === 0) {
          // Coincident neighbors have no direction between them. Give the pair opposite nudges.
          acceleration[0] += entity < neighbor ? -strength : strength;
        } else {
          vec3.scaleAndAdd(acceleration, acceleration, offset, strength / distanceSquared);
        }
      }
    });
}

export function applyAlignment(world: World) {
  const velocities = world.query(Velocity);
  const mean = vec3.create();
  world
    .query(Acceleration, R(Velocity), NeighborOf('*'))
    .each(({ value: acceleration }, { value: velocity }, neighbors) => {
      vec3.zero(mean);
      const neighborVelocity = Velocity.record();
      for (const neighbor of neighbors) {
        vec3.add(mean, mean, velocities.get(neighbor, neighborVelocity).value);
      }
      vec3.scale(mean, mean, 1 / neighbors.length);
      vec3.subtract(mean, mean, velocity);
      vec3.scaleAndAdd(acceleration, acceleration, mean, flockSettings.alignment);
    });
}

export function avoidEdges(world: World) {
  world
    .query(Acceleration, R(Position, Global(FlockBounds)))
    .each(({ value: acceleration }, { value: position }, { radius }) => {
      const distance = vec3.length(position);
      if (distance <= radius) return;
      const strength = flockSettings.edgeStrength * (1 + (distance - radius) * 0.5);
      vec3.scaleAndAdd(acceleration, acceleration, position, -strength / distance);
    });
}

export function moveBoids(world: World) {
  const { minSpeed, maxSpeed } = flockSettings;
  world
    .query(Position, Velocity, Acceleration, R(Global(Time)))
    .each(({ value: position }, { value: velocity }, { value: acceleration }, { delta }) => {
      vec3.scaleAndAdd(velocity, velocity, acceleration, delta);
      vec3.zero(acceleration);
      const speed = vec3.length(velocity);
      if (speed > 0) {
        const clampedSpeed = Math.min(maxSpeed, Math.max(minSpeed, speed));
        vec3.scale(velocity, velocity, clampedSpeed / speed);
      } else {
        velocity[0] = minSpeed;
      }
      vec3.scaleAndAdd(position, position, velocity, delta);
    });
}
