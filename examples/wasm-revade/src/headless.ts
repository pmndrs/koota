import { actions } from './actions';
import { simulate } from './schedule';
import { Movement, Time } from './traits';
import { world } from './world';

const player = actions(world).spawnPlayer();
player.set(Movement, { maxSpeed: 50, damping: 0.99, thrust: 2 });
setInterval(() => {
  world.set(Time, { now: performance.now() });
  simulate(world);
}, 1000 / 60);
