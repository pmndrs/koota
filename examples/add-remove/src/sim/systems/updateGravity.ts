import { Global, R, type World } from 'koota';
import { CONSTANTS } from '../constants';
import { Time, Velocity } from '../trait';

export const updateGravity = ({ world }: { world: World }) => {
  world.query(Velocity, R(Global(Time))).each((velocity, { delta }) => {
    // Apply gravity directly to the velocity
    velocity.y += CONSTANTS.GRAVITY * delta;
  });
};
