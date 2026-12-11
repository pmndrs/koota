import { access, type Entity, type World } from 'koota';
import type { Vec3 } from 'math';
import { Position, Velocity } from '../boids/traits';

const positions = access(Position);

export type GridBoid = { entity: Entity; position: Vec3; cell: number };

export function buildNeighborGrid(world: World, radius: number) {
  const cellSize = Math.abs(radius) || 1;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  const boids = world.query(Position, Velocity).map((entity): GridBoid => {
    const { value: position } = positions.read(world, entity);
    minX = Math.min(minX, position[0]);
    maxX = Math.max(maxX, position[0]);
    minY = Math.min(minY, position[1]);
    maxY = Math.max(maxY, position[1]);
    minZ = Math.min(minZ, position[2]);
    return { entity, position, cell: 0 };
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
