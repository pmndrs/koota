import { particleActions } from './particles/actions';
import { runSchedule } from './schedule';
import { createWorld } from './world';

const world = createWorld();
particleActions(world).initialize();

setInterval(() => runSchedule(world, performance.now()), 1000 / 60);
