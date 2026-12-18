import type { World } from 'koota';
import { NeighborOf, Position } from '../traits';

const radius = 40;
const maxNeighbors = 20;

// Rebuild neighbor relations each frame to exercise relation updates.
export function updateNeighbors({ world }: { world: World }) {
  const entities = world.query(Position).toArray();

  // Remove all neighbors
  for (const entity of entities) {
    entity.remove(NeighborOf('*'));
  }

  for (const entityA of entities) {
    let neighbors = 0;

    const positionA = entityA.get(Position)!;
    for (const entityB of entities) {
      if (entityA.id() === entityB.id()) continue;

      const positionB = entityB.get(Position)!;

      const distance = Math.sqrt(
        (positionA.x - positionB.x) ** 2 +
          (positionA.y - positionB.y) ** 2 +
          (positionA.z - positionB.z) ** 2
      );

      if (distance < radius) {
        entityA.add(NeighborOf(entityB));

        neighbors++;
        if (neighbors >= maxNeighbors) break;
      }
    }
  }
}
