import { ballActions } from './balls/actions';
import { runSchedule } from './schedule';
import { createWorld } from './world';

const world = createWorld();
ballActions(world).initialize();

setInterval(() => runSchedule(world, performance.now()), 1000 / 60);
