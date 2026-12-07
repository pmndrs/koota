import { createWorld, type World } from 'koota';
import { bodyActions } from './bodies/actions';
import { moveBodies, updateGravity } from './bodies/systems';
import { handleRepulse } from './repulsors/systems';
import { updateTime } from './time/systems';
import { Time } from './time/traits';

export { BODY_COUNT, MAX_RADIUS } from './bodies/config';
export { repulsorActions } from './repulsors/actions';

export function createNBodyWorld() {
  const world = createWorld();
  world.add(Time);
  bodyActions(world).initializeBodies();
  return world;
}

export function stepNBody(world: World, delta: number) {
  updateTime(world, delta);
  updateGravity(world);
  handleRepulse(world);
  moveBodies(world);
}
