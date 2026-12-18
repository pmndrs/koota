import type { World } from 'koota';
import { Ball, Position, Scale, Time, Velocity } from '../traits';

export function updateBallCollision(world: World) {
  const { delta } = world.get(Time)!;
  const invDelta = delta > 0 ? 1 / delta : 0;

  const tables = world.query(Position, Velocity, Ball).tables();
  for (let a = 0; a < tables.length; a++) {
    const { table: tableA, archetype: archetypeA } = tables[a];
    const [positionA, velocityA, ballA] = tableA.columns;
    const aPosX = positionA.x;
    const aPosY = positionA.y;
    const aVelX = velocityA.x;
    const aVelY = velocityA.y;
    const aRadius = ballA.radius;

    for (let ai = 0; ai < tableA.count; ai++) {
      const entityA = archetypeA.entities[ai];

      const xA = aPosX[ai];
      const yA = aPosY[ai];
      const scaleA = entityA.get(Scale)?.value ?? 1;
      const radiusA = aRadius[ai] * scaleA;
      const massA = radiusA * radiusA * Math.PI;

      for (let b = a; b < tables.length; b++) {
        const { table: tableB, archetype: archetypeB } = tables[b];
        const [positionB, velocityB, ballB] = tableB.columns;
        const bStart = tableA === tableB ? ai + 1 : 0;
        const bPosX = positionB.x;
        const bPosY = positionB.y;
        const bVelX = velocityB.x;
        const bVelY = velocityB.y;
        const bRadius = ballB.radius;

        for (let bi = bStart; bi < tableB.count; bi++) {
          const entityB = archetypeB.entities[bi];

          const xB = bPosX[bi];
          const yB = bPosY[bi];
          const scaleB = entityB.get(Scale)?.value ?? 1;
          const radiusB = bRadius[bi] * scaleB;

          const rsum = radiusA + radiusB;
          const dx = xA - xB;
          const dy = yA - yB;

          // AABB early-out
          if (dx > rsum || -dx > rsum || dy > rsum || -dy > rsum) continue;

          // Circle overlap check
          const distSq = dx * dx + dy * dy;
          if (distSq >= rsum * rsum) continue;

          // Penetration along the center line (mirrors reference scaling by radius sum)
          const dist = Math.sqrt(distSq) || 1;
          const penetration = dist - rsum; // negative
          const invNorm = 1 / rsum;
          const offX = dx * penetration * invNorm;
          const offY = dy * penetration * invNorm;

          // Mass-based momentum distribution (πr²)
          const massB = radiusB * radiusB * Math.PI;
          const invTotal = 1 / (massA + massB);
          const ratioA = massB * invTotal; // push A by proportion of B
          const ratioB = massA * invTotal; // push B by proportion of A

          // Convert position-like offsets to per-second velocity impulses
          aVelX[ai] -= offX * ratioA * invDelta;
          aVelY[ai] -= offY * ratioA * invDelta;
          bVelX[bi] += offX * ratioB * invDelta;
          bVelY[bi] += offY * ratioB * invDelta;
        }
      }
    }
  }
}
