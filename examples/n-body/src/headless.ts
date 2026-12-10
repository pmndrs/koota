// Based on Sander Mertens' ECS N-Body simulation for Flecs
// https://github.com/SanderMertens/ecs_nbody

import { bodyActions } from './bodies/actions';
import { runSchedule } from './schedule';
import { createWorld } from './world';

const world = createWorld();
bodyActions(world).initialize();

setInterval(() => runSchedule(world, performance.now()), 1000 / 60);
