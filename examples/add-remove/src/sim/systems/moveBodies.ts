import { Global, R, type World } from 'koota';
import { Position, Time, Velocity } from '../trait';

export const moveBodies = ({ world }: { world: World }) => {
  world.query(Position, R(Velocity, Global(Time))).each((position, velocity, { delta }) => {
    position.x += velocity.x * delta;
    position.y += velocity.y * delta;
  });
};
