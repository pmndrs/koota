import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { renderBodies, uploadBodies } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  uploadBodies(world);
  renderBodies(world);
  updateFps(world);
  drawFps(world);
});
