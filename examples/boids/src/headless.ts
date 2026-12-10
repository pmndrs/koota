import { boidActions } from './boids/actions';
import { runSchedule } from './schedule';
import { createWorld } from './world';

const world = createWorld();
boidActions(world).initialize();

setInterval(() => runSchedule(world, performance.now()), 1000 / 60);
