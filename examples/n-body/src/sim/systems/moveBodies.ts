import { Global, type World } from 'koota';
import { CONSTANTS } from '../constants';
import { Position, Time, Velocity } from '../traits';

export const moveBodies = ({ world }: { world: World }) => {
  world.query(Position, Velocity, Global(Time)).each((position, velocity, { delta }) => {
    position.x += CONSTANTS.SPEED * velocity.x * delta;
    position.y += CONSTANTS.SPEED * velocity.y * delta;
  });
};
