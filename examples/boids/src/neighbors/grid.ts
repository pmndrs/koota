import type { Entity, EntityView } from 'koota';
import type { Vec3 } from 'math';
import type { Position } from '../boids/traits';

export type GridBoid = { entity: Entity; position: Vec3; cell: number };

export function buildNeighborGrid(positions: EntityView<[typeof Position]>, radius: number) {
  const cellSize = Math.abs(radius) || 1;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  const boids = positions.map((entity): GridBoid => {
    const { value: position } = positions.get(entity);
    minX = Math.min(minX, position[0]);
    maxX = Math.max(maxX, position[0]);
    minY = Math.min(minY, position[1]);
    return { entity, position, cell: 0 };
  });

  // Leave a one-cell border so each boid can reach the eight adjacent XY cells.
  const left = Math.floor(minX / cellSize) - 1;
  const bottom = Math.floor(minY / cellSize) - 1;
  const width = Math.floor(maxX / cellSize) - left + 2;
  const cells: GridBoid[][] = [];
  // Fill each bucket in query order so the neighbor limit preserves that order.
  for (const boid of boids) {
    const x = Math.floor(boid.position[0] / cellSize) - left;
    const y = Math.floor(boid.position[1] / cellSize) - bottom;
    boid.cell = y * width + x;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        (cells[boid.cell + dy * width + dx] ??= []).push(boid);
      }
    }
  }

  return { boids, cells, radius };
}
