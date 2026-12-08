import type { EntityView } from 'koota';
import type { Position } from '../boids/traits';

export function buildNeighborGrid(positions: EntityView<[typeof Position]>, radius: number) {
  const cellSize = radius || 1;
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
  const cells: (typeof boids)[] = [];
  // Fill each bucket in query order so the neighbor limit preserves that order.
  for (const boid of boids) {
    const center = cellIndex(boid.cellX, boid.cellY);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        (cells[center + dy * width + dx] ??= []).push(boid);
      }
    }
  }

  return {
    boids,
    candidatesFor(boid: (typeof boids)[number]) {
      return cells[cellIndex(boid.cellX, boid.cellY)];
    },
  };
}
