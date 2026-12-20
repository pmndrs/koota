import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { syncThreeTransforms } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncThreeTransforms(world);
  updateFps(world);
  drawFps(world);
});
