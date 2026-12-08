import { playerActions } from '../../player/actions';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
playerActions(world).spawn();
runSchedule(world);
setInterval(() => runSchedule(world), 1000 / 60);
