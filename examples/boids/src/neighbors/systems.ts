import type { Entity, World } from 'koota';
import { vec3 } from 'math';
import { flockSettings } from '../boids/config';
import { Position, Velocity } from '../boids/traits';
import { neighborActions } from './actions';
import { buildNeighborGrid } from './grid';
import { NeighborGrid } from './traits';

export function rebuildNeighborGrid(world: World) {
  const positions = world.query(Position, Velocity).select(Position);
  world.set(NeighborGrid, buildNeighborGrid(positions, flockSettings.neighborRadius));
}

export function updateNeighbors(world: World) {
  const { boids, cells, radius } = world.get(NeighborGrid)!;
  const maxNeighbors = Math.floor(flockSettings.maxNeighbors);
  const neighbors = neighborActions(world);

  const next: Entity[] = [];
  const distances: number[] = [];
  for (const boid of boids) {
    next.length = 0;
    distances.length = 0;
    let cutoff = radius * radius;
    for (const other of cells[boid.cell]) {
      if (maxNeighbors <= 0) break;
      if (boid === other) continue;
      const distance = vec3.squaredDistance(boid.position, other.position);
      if (distance >= cutoff) continue;

      // Insert by distance, dropping the farthest bird once the list fills.
      let i = Math.min(next.length, maxNeighbors - 1);
      while (i > 0 && distance < distances[i - 1]) {
        next[i] = next[i - 1];
        distances[i] = distances[i - 1];
        i--;
      }
      next[i] = other.entity;
      distances[i] = distance;
      if (next.length === maxNeighbors) cutoff = distances[maxNeighbors - 1];
    }

    neighbors.set(boid.entity, next);
  }
}
