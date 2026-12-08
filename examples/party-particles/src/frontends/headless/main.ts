import { measure, requestAnimationFrame } from '@examples/bench-tools';
import { particleActions } from '../../particles/actions';
import { createWorld } from '../../world';
import { runSchedule } from './schedule';

const world = createWorld();
particleActions(world).initialize();

async function frame() {
  await measure(() => runSchedule(world));
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
