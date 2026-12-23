import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { syncInstances } from '../three/systems';

// React Three Fiber draws the scene after its useFrame callbacks.
export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncInstances(world);
  updateFps(world);
  drawFps(world);
});
