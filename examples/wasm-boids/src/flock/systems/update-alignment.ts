import type { World } from 'koota';
import { Forces, NeighborOf, Velocity } from '../traits';
import { CONFIG } from '../config';

export const updateAlignment = ({ world }: { world: World }) => {
  const { alignmentFactor } = CONFIG;

  world.query(Forces, Velocity, NeighborOf('*')).each(({ alignment }, velocity, neighbors) => {
    let x = 0;
    let y = 0;
    let z = 0;

    if (!neighbors.length) {
      alignment.write([0, 0, 0]);
      return;
    }

    for (const neighbor of neighbors) {
      const neighborVelocity = neighbor.get(Velocity)!;
      x += neighborVelocity.x;
      y += neighborVelocity.y;
      z += neighborVelocity.z;
    }

    // Average neighbor velocity minus own velocity = steering force
    x = (x / neighbors.length - velocity.x) * alignmentFactor;
    y = (y / neighbors.length - velocity.y) * alignmentFactor;
    z = (z / neighbors.length - velocity.z) * alignmentFactor;
    alignment.set(0, x);
    alignment.set(1, y);
    alignment.set(2, z);
  });
};
