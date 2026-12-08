// Based on Sander Mertens' ECS N-Body simulation for Flecs
// https://github.com/SanderMertens/ecs_nbody

import { measure, requestAnimationFrame } from '@examples/bench-tools';
import { bodyActions } from '../../bodies/actions';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
bodyActions(world).initialize();

async function frame() {
  await measure(() => runSchedule(world));
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
