import { Global, R, type World } from 'koota';
import { Time } from '../shared';
import { SPEED } from './config';
import { Position, Velocity } from './traits';

export function moveBodies(world: World) {
  world.query(Position, R(Velocity, Global(Time))).each((position, velocity, { delta }) => {
    position.x += SPEED * velocity.x * delta;
    position.y += SPEED * velocity.y * delta;
  });
}
