import type { World } from 'koota';
import { Ball, Position, Scale, Time, Velocity } from '../traits';

/**
 * updateBallCollision with a tighter inner loop, as the best TS reference for the Rust system.
 * Scale is read from its column like everything else, where the original asks the entity for it
 * on every pair.
 */
export function updateBallCollisionTight(world: World) {
  const { delta } = world.get(Time)!;
  const invDelta = delta > 0 ? 1 / delta : 0;

  const tables = world.query(Position, Velocity, Ball, Scale).tables();
  for (let a = 0; a < tables.length; a++) {
    const { table: tableA } = tables[a];
    const [positionA, velocityA, ballA, scaleA] = tableA.columns;
    const aPosX = positionA.x;
    const aPosY = positionA.y;
    const aVelX = velocityA.x;
    const aVelY = velocityA.y;
    const aRadius = ballA.radius;
    const aScale = scaleA.value;

    for (let ai = 0; ai < tableA.count; ai++) {
      const xA = aPosX[ai];
      const yA = aPosY[ai];
      const radiusA = aRadius[ai] * aScale[ai];
      const massA = radiusA * radiusA;
      // The first ball's impulse stays in locals across its pairs.
      let impulseX = 0;
      let impulseY = 0;

      for (let b = a; b < tables.length; b++) {
        const { table: tableB } = tables[b];
        const [positionB, velocityB, ballB, scaleB] = tableB.columns;
        const bPosX = positionB.x;
        const bPosY = positionB.y;
        const bVelX = velocityB.x;
        const bVelY = velocityB.y;
        const bRadius = ballB.radius;
        const bScale = scaleB.value;

        for (let bi = a === b ? ai + 1 : 0; bi < tableB.count; bi++) {
          const radiusB = bRadius[bi] * bScale[bi];
          const rsum = radiusA + radiusB;
          const dx = xA - bPosX[bi];
          const dy = yA - bPosY[bi];

          // Circle overlap check
          const distSq = dx * dx + dy * dy;
          if (distSq >= rsum * rsum) continue;

          // Penetration along the center line, scaled by the radius sum
          const amount = ((Math.sqrt(distSq) || 1) - rsum) / rsum;

          // Mass-based momentum distribution. Area stands in for mass, and pi cancels.
          const massB = radiusB * radiusB;
          const invTotal = 1 / (massA + massB);

          // Convert position-like offsets to per-second velocity impulses
          impulseX += dx * amount * massB * invTotal;
          impulseY += dy * amount * massB * invTotal;
          bVelX[bi] += dx * amount * massA * invTotal * invDelta;
          bVelY[bi] += dy * amount * massA * invTotal * invDelta;
        }
      }

      aVelX[ai] -= impulseX * invDelta;
      aVelY[ai] -= impulseY * invDelta;
    }
  }
}
