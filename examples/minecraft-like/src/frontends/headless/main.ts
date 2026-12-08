import { createWorld } from '../../world';
import { runSchedule } from './schedule';
const world = createWorld();
setInterval(() => runSchedule(world), 1000 / 60);
