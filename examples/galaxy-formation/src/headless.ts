import { cosmosActions } from './cosmos/actions';
import { runSchedule } from './schedule';
import { Star } from './stars/traits';
import { Time } from './time/traits';
import { createWorld } from './world';

const world = createWorld();
cosmosActions(world).initialize();

// Steps for a second at a time, then reports how far the galaxy has come
setInterval(() => {
  const until = performance.now() + 1000;
  while (performance.now() < until) runSchedule(world);
  const gigayears = (world.get(Time)!.elapsed / 1000).toFixed(3);
  console.log(`${gigayears} Gyr, ${world.query(Star).length} star clusters`);
}, 0);
