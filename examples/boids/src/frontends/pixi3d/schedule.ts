import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { syncBirds, syncClock } from './systems';

// The PixiJS application draws its stage after the ticker runs this.
export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncBirds(world);
  syncClock(world);
  updateFps(world);
  drawFps(world);
});
