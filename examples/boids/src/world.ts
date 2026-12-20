import { createWorld as createKootaWorld } from 'koota';
import { FlockBounds } from './boids/traits';
import { NeighborGrid } from './neighbors/traits';
import { Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, FlockBounds, NeighborGrid);
  return world;
}
