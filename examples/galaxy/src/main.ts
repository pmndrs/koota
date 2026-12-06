import { createWorld, type World } from 'koota';
import { updateGravity } from './bodies/gravity';
import { initializeBodies } from './bodies/initialization';
import { moveBodies } from './bodies/motion';
import { handleRepulse } from './repulsors/systems';
import { Time } from './shared';

export { BODY_COUNT, MAX_RADIUS } from './bodies/config';
export { spawnRepulsor } from './repulsors/actions';

export function createGalaxyWorld() {
  const world = createWorld();
  world.add(Time);
  initializeBodies(world);
  return world;
}

export function stepGalaxy(world: World, delta: number) {
  world.set(Time, { delta: Math.min(delta, 1 / 30) });
  updateGravity(world);
  handleRepulse(world);
  moveBodies(world);
}
