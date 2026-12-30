import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { colorBodies, syncInstances } from './systems';

// The PixiJS application draws its stage after the ticker runs this.
export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncInstances(world);
  colorBodies(world);
  updateFps(world);
  drawFps(world);
});
