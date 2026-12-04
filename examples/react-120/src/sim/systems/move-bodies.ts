import { Global, Not, R, type World } from 'koota';
import { Dragging, Position, Time, Velocity } from '../traits';

export function moveBodies(world: World) {
  world
    .query(Position, R(Velocity), Not(Dragging), R(Global(Time)))
    .each((position, velocity, { delta }) => {
      position.x += velocity.x * delta;
      position.y += velocity.y * delta;
    });
}
