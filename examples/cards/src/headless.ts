import { handActions } from './hands/actions';
import { Viewport } from './input/traits';
import { runSchedule } from './schedule';
import { createWorld } from './world';

const world = createWorld();
world.set(Viewport, { width: 1280, height: 720 });
handActions(world).initialize();

setInterval(() => runSchedule(world, performance.now()), 1000 / 60);
