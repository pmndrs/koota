import { handActions } from '../../hands/actions';
import { Viewport } from '../../input/traits';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
world.set(Viewport, { width: 1280, height: 720 });
handActions(world).initialize();

setInterval(() => runSchedule(world), 1000 / 60);
