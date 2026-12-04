import { Global, Not, type World } from 'koota';
import { Dragging, Position, Time, Velocity } from '../traits';

export function moveBodies(world: World) {
  world
    .query(Position, Velocity, Not(Dragging), Global(Time))
    .each((position, velocity, { delta }) => {
      position.x += velocity.x * delta;
      position.y += velocity.y * delta;
    });
}
