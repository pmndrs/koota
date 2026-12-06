import { measure, requestAnimationFrame } from '@examples/bench-tools';
import { createFormationWorld, stepFormation } from './main';

const world = createFormationWorld();

async function frame() {
  await measure(() => stepFormation(world));
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
