// Based on Sander Mertens' ECS N-Body simulation for Flecs
// https://github.com/SanderMertens/ecs_nbody

import { measure, requestAnimationFrame } from '@examples/bench-tools';
import { createNBodyWorld, stepNBody } from './index';

const world = createNBodyWorld();
let last: number | undefined;

async function frame(now: number) {
  const delta = (now - (last ?? now)) / 1000;
  last = now;
  await measure(() => stepNBody(world, delta));
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
