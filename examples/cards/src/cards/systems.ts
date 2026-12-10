import { R, type World } from 'koota';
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
    .query(Card, Velocity, Position, Rotation, Scale)
    .select(R(Velocity), Position, Rotation, Scale)
    .each((velocity, position, rotation, scale, entity) => {
      const isDragging = entity.has(Dragging);
      const speedSq = velocity.x * velocity.x + velocity.y * velocity.y;
      // Settle flat once the released card moves slower than 5 pixels per second.
      const shouldSnapNeutral = reducedMotion || (!isDragging && speedSq < 25);

      position.z = isDragging ? 50 : 0;

      rotation.x = shouldSnapNeutral ? 0 : clamp(-velocity.y * 0.015, -20, 20);
      rotation.y = shouldSnapNeutral ? 0 : clamp(velocity.x * 0.015, -20, 20);

      scale.x = scale.y = scale.z = isDragging ? 1.08 : atRest;
    });
}
