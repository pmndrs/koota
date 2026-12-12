import { Not, R, type World } from 'koota';
import { clamp, lerp } from 'math';
import { Dragging, DragSamples, ReducedMotion, Viewport } from '../input/traits';
import { Time } from '../time/traits';
import { restingScale } from './size';
import { Card, Position, Rotation, Scale, Velocity } from './traits';

export function moveDraggedCards(world: World) {
  const cards = world.query(Card, Position, Velocity);
  const { delta } = world.get(Time)!;
  const invDelta = delta > 0 ? 1 / delta : 0;
  // Close half the gap to pointer velocity every 1/60 second and limit flick momentum.
  const blend = 1 - 0.5 ** (delta * 60);
  for (const { entity, x, y, pickup } of world.get(DragSamples)!.current) {
    if (!cards.has(entity)) continue;
    const position = entity.get(Position)!;
    const velocity = entity.get(Velocity)!;
    entity.set(Position, { x, y });
    entity.set(Velocity, {
      x: pickup ? 0 : clamp(lerp(velocity.x, (x - position.x) * invDelta, blend), -1500, 1500),
      y: pickup ? 0 : clamp(lerp(velocity.y, (y - position.y) * invDelta, blend), -1500, 1500),
    });
  }
}

export function updateTransform(world: World) {
  const viewport = world.get(Viewport)!;
  const atRest = restingScale(viewport.width, viewport.height);
  const reducedMotion = world.has(ReducedMotion);

  world
    .query(Card, Velocity, Position, Rotation, Scale, Not(Dragging))
    .select(R(Velocity), Position, Rotation, Scale)
    .eachRow((velocity, position, rotation, scale, row) => {
      const vx = velocity.x[row];
      const vy = velocity.y[row];
      // Settle flat once the released card moves slower than 5 pixels per second.
      const shouldSnapNeutral = reducedMotion || vx * vx + vy * vy < 25;

      position.z[row] = 0;
      rotation.x[row] = shouldSnapNeutral ? 0 : clamp(-vy * 0.015, -20, 20);
      rotation.y[row] = shouldSnapNeutral ? 0 : clamp(vx * 0.015, -20, 20);
      scale.x[row] = scale.y[row] = scale.z[row] = atRest;
    });

  world
    .query(Card, Velocity, Position, Rotation, Scale, Dragging)
    .select(R(Velocity), Position, Rotation, Scale)
    .eachRow((velocity, position, rotation, scale, row) => {
      position.z[row] = 50;
      rotation.x[row] = reducedMotion ? 0 : clamp(-velocity.y[row] * 0.015, -20, 20);
      rotation.y[row] = reducedMotion ? 0 : clamp(velocity.x[row] * 0.015, -20, 20);
      scale.x[row] = scale.y[row] = scale.z[row] = 1.08;
    });
}
