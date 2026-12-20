import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { renderBoids, uploadBoids } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  uploadBoids(world);
  renderBoids(world);
  updateFps(world);
  drawFps(world);
});
