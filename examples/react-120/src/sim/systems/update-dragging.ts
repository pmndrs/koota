import { Global, R, type World } from 'koota';
import { Dragging, Pointer, Position, Time, Velocity } from '../traits';
import { lerp } from '../../utils/lerp';

const BASE_ALPHA_60 = 0.5;

export function updateDragging(world: World) {
  world
    .query(Position, Velocity, R(Dragging, Global(Pointer), Global(Time)))
    .each((position, velocity, dragging, pointer, { delta }) => {
      const oldX = position.x;
      const oldY = position.y;

      position.x = pointer.x - dragging.offset.x;
      position.y = pointer.y - dragging.offset.y;

      // Lerp velocity with position delta for smooth momentum
      const alpha = 1 - Math.pow(1 - BASE_ALPHA_60, delta * 60);
      const invDelta = delta > 0 ? 1 / delta : 0;
      const targetVX = (position.x - oldX) * invDelta;
      const targetVY = (position.y - oldY) * invDelta;
      velocity.x = lerp(velocity.x, targetVX, alpha);
      velocity.y = lerp(velocity.y, targetVY, alpha);
    });
}
