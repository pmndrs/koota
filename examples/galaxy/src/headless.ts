// Based on Sander Mertens' ECS N-Body simulation for Flecs
// https://github.com/SanderMertens/ecs_nbody

import { measure, requestAnimationFrame } from '@examples/bench-tools';
import { createGalaxyWorld, stepGalaxy } from './main';

const world = createGalaxyWorld();
let last: number | undefined;

async function frame(now: number) {
  const delta = (now - (last ?? now)) / 1000;
  last = now;
  await measure(() => stepGalaxy(world, delta));
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
