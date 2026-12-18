import type { World } from 'koota';
import { Forces, NeighborOf, Position } from '../traits';
import { CONFIG } from '../config';

export const updateSeparation = ({ world }: { world: World }) => {
  const { separationFactor } = CONFIG;

  world.query(Forces, Position, NeighborOf('*')).each(({ separation }, position, neighbors) => {
    let x = 0;
    let y = 0;
    let z = 0;

    if (!neighbors.length) {
      separation.write([0, 0, 0]);
      return;
    }

    for (const neighbor of neighbors) {
      const neighborPosition = neighbor.get(Position)!;
      const dx = position.x - neighborPosition.x;
      const dy = position.y - neighborPosition.y;
      const dz = position.z - neighborPosition.z;
      const distanceSq = dx * dx + dy * dy + dz * dz;
      if (distanceSq === 0) continue;

      // Inverse linear law for separation (softer but longer range than inverse square)
      x += dx / distanceSq;
      y += dy / distanceSq;
      z += dz / distanceSq;
    }

    x = (x / neighbors.length) * separationFactor;
    y = (y / neighbors.length) * separationFactor;
    z = (z / neighbors.length) * separationFactor;
    separation.set(0, x);
    separation.set(1, y);
    separation.set(2, z);
  });
};
