import type { World } from 'koota';
import { Ball, Position, Scale, Time, Velocity } from '../traits';

export function updateBallCollision(world: World) {
  const { delta } = world.get(Time)!;
  const invDelta = delta > 0 ? 1 / delta : 0;
  const balls = world.query(Position, Velocity, Ball);

  balls.each((positionA, velocityA, ballA, entityA, indexA) => {
    const scaleA = entityA.get(Scale)?.value ?? 1;
    const radiusA = ballA.radius * scaleA;
    const massA = radiusA * radiusA * Math.PI;

    balls.each((positionB, velocityB, ballB, entityB, indexB) => {
      // Each pair is resolved once
      if (indexB <= indexA) return;

      const scaleB = entityB.get(Scale)?.value ?? 1;
      const radiusB = ballB.radius * scaleB;

      const rsum = radiusA + radiusB;
      const dx = positionA.x - positionB.x;
      const dy = positionA.y - positionB.y;

      // AABB early-out
      if (dx > rsum || -dx > rsum || dy > rsum || -dy > rsum) return;

      // Circle overlap check
      const distSq = dx * dx + dy * dy;
      if (distSq >= rsum * rsum) return;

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
      velocityA.x -= offX * ratioA * invDelta;
      velocityA.y -= offY * ratioA * invDelta;
      velocityB.x += offX * ratioB * invDelta;
      velocityB.y += offY * ratioB * invDelta;
    });
  });
}
