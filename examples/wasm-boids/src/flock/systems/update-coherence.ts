import type { World } from 'koota';
import { Forces, NeighborOf, Position } from '../traits';
import { CONFIG } from '../config';

export const updateCoherence = ({ world }: { world: World }) => {
  const { coherenceFactor } = CONFIG;

  world.query(Forces, Position, NeighborOf('*')).each(({ coherence }, position, neighbors) => {
    let x = 0;
    let y = 0;
    let z = 0;

    if (!neighbors.length) {
      coherence.write([0, 0, 0]);
      return;
    }

    for (const neighbor of neighbors) {
      const neighborPosition = neighbor.get(Position)!;
      x += neighborPosition.x;
      y += neighborPosition.y;
      z += neighborPosition.z;
    }

    x /= neighbors.length;
    y /= neighbors.length;
    z /= neighbors.length;

    x -= position.x;
    y -= position.y;
    z -= position.z;

    x *= coherenceFactor;
    y *= coherenceFactor;
    z *= coherenceFactor;
    coherence.set(0, x);
    coherence.set(1, y);
    coherence.set(2, z);
  });
};
