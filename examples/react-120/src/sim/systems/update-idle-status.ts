import { Not, R, type World } from 'koota';
import { Ball, Dragging, IsIdle, Velocity } from '../traits';

const IDLE_THRESHOLD = 0.1;

export function updateIdleStatus(world: World) {
  // Add IsIdle to stopped balls
  world.query(R(Ball, Velocity), Not(IsIdle), Not(Dragging)).each((_ball, velocity, entity) => {
    const speed = Math.sqrt(velocity.x ** 2 + velocity.y ** 2);
    if (speed < IDLE_THRESHOLD) entity.add(IsIdle);
  });

  // Remove IsIdle from moving balls
  world.query(R(Ball, Velocity), IsIdle, Not(Dragging)).each((_ball, velocity, entity) => {
    const speed = Math.sqrt(velocity.x ** 2 + velocity.y ** 2);
    if (speed >= IDLE_THRESHOLD) entity.remove(IsIdle);
  });

  // Remove IsIdle from dragged balls
  world.query(Ball, IsIdle, Dragging).forEach((entity) => {
    entity.remove(IsIdle);
  });
}
