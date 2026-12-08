import type { Entity, World } from 'koota';
import { vec3 } from 'math';
import { flockSettings } from '../boids/config';
import { Position, Velocity } from '../boids/traits';
import { buildNeighborGrid } from './grid';
import { NeighborGrid, NeighborOf } from './traits';

export function rebuildNeighborGrid(world: World) {
  const positions = world.query(Position, Velocity).select(Position);
  world.set(NeighborGrid, buildNeighborGrid(positions, flockSettings.neighborRadius));
}

export function updateNeighbors(world: World) {
  const { boids, cells, radius } = world.get(NeighborGrid)!;
  const { maxNeighbors } = flockSettings;
  const next: Entity[] = [];
  for (const boid of boids) {
    next.length = 0;
    for (const other of cells[boid.cell]) {
      if (next.length >= maxNeighbors) break;
      if (boid === other) continue;
      if (vec3.squaredDistance(boid.position, other.position) >= radius ** 2) continue;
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
