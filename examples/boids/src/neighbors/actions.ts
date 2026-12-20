import { createActions, type Entity } from 'koota';
import { NeighborOf } from './traits';

export const neighborActions = createActions((world) => ({
  // Reads committed relations, so set each boid's neighbors only once per defer scope.
  set(boid: Entity, neighbors: readonly Entity[]) {
    const previous = world.targetsFor(boid, NeighborOf);
    for (const target of previous) {
      if (!neighbors.includes(target)) boid.remove(NeighborOf(target));
    }
    for (const target of neighbors) {
      if (!previous.includes(target)) boid.add(NeighborOf(target));
    }
  },
}));
