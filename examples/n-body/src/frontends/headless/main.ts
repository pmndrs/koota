// Based on Sander Mertens' ECS N-Body simulation for Flecs
// https://github.com/SanderMertens/ecs_nbody

import { bodyActions } from '../../bodies/actions';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
bodyActions(world).initialize();

setInterval(() => runSchedule(world), 1000 / 60);
