import type { Entity, World } from 'koota';
import { Ball, Position, Scale, Time, Velocity } from '../traits';

// The first ball of a pair, held while the walk of second balls runs
const first = { x: 0, y: 0, radius: 0, mass: 0, index: 0 };
// The first ball's velocity, which every ball it overlaps pushes
const pushed = { x: 0, y: 0 };
// One over the frame's delta, which turns an offset into a velocity
const frame = { invDelta: 0 };

// Resolves the first ball against one other. It is declared once and reads the first ball from
// the objects above. A callback made for each first ball would read it from its scope, which
// makes the walk slower and allocates for every ball.
function collide(
  positionB: { x: number; y: number },
  velocityB: { x: number; y: number },
  ballB: { radius: number },
  entityB: Entity,
  indexB: number
) {
  // Each pair is resolved once
  if (indexB <= first.index) return;

  const scaleB = entityB.get(Scale)?.value ?? 1;
  const radiusB = ballB.radius * scaleB;

  const rsum = first.radius + radiusB;
  const dx = first.x - positionB.x;
  const dy = first.y - positionB.y;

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
  const invTotal = 1 / (first.mass + massB);
  const ratioA = massB * invTotal; // push A by proportion of B
  const ratioB = first.mass * invTotal; // push B by proportion of A

  // Convert position-like offsets to per-second velocity impulses
  pushed.x -= offX * ratioA * frame.invDelta;
  pushed.y -= offY * ratioA * frame.invDelta;
  velocityB.x += offX * ratioB * frame.invDelta;
  velocityB.y += offY * ratioB * frame.invDelta;
}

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
