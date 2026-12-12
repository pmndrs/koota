import { R, type Entity, type World } from 'koota';
import type { Vec3 } from 'math';
import { Position, Velocity } from '../boids/traits';

export type GridBoid = { entity: Entity; position: Vec3; cell: number };

export function buildNeighborGrid(world: World, radius: number) {
  const cellSize = Math.abs(radius) || 1;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  const boids: GridBoid[] = [];
  world
    .query(R(Position), Velocity)
    .select(R(Position))
    .each(({ value: position }, entity) => {
      const x = position[0];
      const y = position[1];
      const z = position[2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      boids.push({ entity, position: [x, y, z], cell: 0 });
    });

  // Leave a one-cell border on every side for neighboring buckets.
  const left = Math.floor(minX / cellSize) - 1;
  const bottom = Math.floor(minY / cellSize) - 1;
  const width = Math.floor(maxX / cellSize) - left + 2;
  const back = Math.floor(minZ / cellSize) - 1;
  const layer = width * (Math.floor(maxY / cellSize) - bottom + 2);
  const cells: GridBoid[][] = [];
  for (const boid of boids) {
    const x = Math.floor(boid.position[0] / cellSize) - left;
    const y = Math.floor(boid.position[1] / cellSize) - bottom;
    const z = Math.floor(boid.position[2] / cellSize) - back;
    boid.cell = z * layer + y * width + x;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          (cells[boid.cell + dz * layer + dy * width + dx] ??= []).push(boid);
        }
      }
    }
  }

  return { boids, cells, radius };
}
