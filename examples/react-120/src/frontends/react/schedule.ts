import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { syncBallTransform } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncBallTransform(world);
  updateFps(world);
  drawFps(world);
});
