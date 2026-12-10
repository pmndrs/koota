import { playerActions } from './player/actions';
import { runSchedule } from './schedule';
import { createWorld } from './world';

const world = createWorld();
playerActions(world).spawn();

setInterval(() => runSchedule(world, performance.now()), 1000 / 60);
