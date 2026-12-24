import { cosmosActions } from './cosmos/actions';
import { createNodePool } from './helpers/node';
import { runSchedule } from './schedule';
import { Star } from './stars/traits';
import { Time } from './time/traits';
import { Workers } from './workers/traits';
import { createWorld } from './world';

const world = createWorld();
if (typeof SharedArrayBuffer !== 'undefined') world.add(Workers(createNodePool()));
cosmosActions(world).initialize();

setInterval(() => runSchedule(world, performance.now()), 1000 / 60);

setInterval(() => {
  const gigayears = (world.get(Time)!.elapsed / 1000).toFixed(3);
  console.log(`${gigayears} Gyr, ${world.query(Star).length} star clusters`);
}, 1000);
