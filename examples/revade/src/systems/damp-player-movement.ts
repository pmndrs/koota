import { R, type World } from 'koota';
import { Input, Movement } from '../traits';

export function dampPlayerMovement(world: World) {
  world.query(Movement, R(Input)).each(({ velocity, damping }, input) => {
    if (input.lengthSq() === 0) {
      velocity.multiplyScalar(damping);
    }
  });
}
