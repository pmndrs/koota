import { system, type Entity } from 'koota';
import { flockSettings } from '../boids/config';
import { neighborActions } from './actions';
import { buildNeighborGrid } from './grid';
import { NeighborGrid } from './traits';

export const rebuildNeighborGrid = system((world) => {
  buildNeighborGrid(world, flockSettings.neighborRadius);
});

export const updateNeighbors = system((world) => {
  const { boids, cells, radius } = world.get(NeighborGrid)!;
  const { entity, x, y, z, cell } = boids.columns;
  const maxNeighbors = Math.floor(flockSettings.maxNeighbors);
  const neighbors = neighborActions(world);

  const next: Entity[] = [];
  const distances: number[] = [];
  for (let row = 0; row < boids.count; row++) {
    next.length = 0;
    distances.length = 0;
    let cutoff = radius * radius;
    for (const other of cells[cell[row]]) {
      if (maxNeighbors <= 0) break;
      if (row === other) continue;
      const dx = x[row] - x[other];
      const dy = y[row] - y[other];
      const dz = z[row] - z[other];
      const distance = dx * dx + dy * dy + dz * dz;
      if (distance >= cutoff) continue;

      // Insert by distance, dropping the farthest bird once the list fills.
      let i = Math.min(next.length, maxNeighbors - 1);
      while (i > 0 && distance < distances[i - 1]) {
        next[i] = next[i - 1];
        distances[i] = distances[i - 1];
        i--;
      }
      next[i] = entity[other];
      distances[i] = distance;
      if (next.length === maxNeighbors) cutoff = distances[maxNeighbors - 1];
    }

    neighbors.set(entity[row], next);
  }
});
