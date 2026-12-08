import { measure, requestAnimationFrame } from '@examples/bench-tools';
import { boidActions } from '../../boids/actions';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
boidActions(world).initialize();

async function frame() {
  await measure(() => runSchedule(world));
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
