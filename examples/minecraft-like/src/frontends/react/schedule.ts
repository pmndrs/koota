import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { syncRisingBlocks, syncTransforms } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncTransforms(world);
  syncRisingBlocks(world);
  updateFps(world);
  drawFps(world);
});
