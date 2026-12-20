import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { syncInstances } from '../three/systems';

// Threlte draws the scene after its tasks.
export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncInstances(world);
  updateFps(world);
  drawFps(world);
});
