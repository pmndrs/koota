import { boidActions } from '../../boids/actions';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
boidActions(world).initialize();

setInterval(() => runSchedule(world), 1000 / 60);
