import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { drawSpellArt } from './spell-art/systems';
import { syncToDOM } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncToDOM(world);
  drawSpellArt(world);
  updateFps(world);
  drawFps(world);
});
