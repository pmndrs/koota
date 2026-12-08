import { particleActions } from '../../particles/actions';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
particleActions(world).initialize();

setInterval(() => runSchedule(world), 1000 / 60);
