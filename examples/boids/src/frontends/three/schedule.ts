import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { renderScene, syncInstances } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  syncInstances(world);
  renderScene(world);
  updateFps(world);
  drawFps(world);
});
