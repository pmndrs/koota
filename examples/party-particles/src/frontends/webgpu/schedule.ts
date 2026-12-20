import { drawFps, updateFps } from '@examples/fps';
import { system } from 'koota';
import { runSchedule } from '../../schedule';
import { renderParticles, uploadParticles } from './systems';

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now);
  uploadParticles(world);
  renderParticles(world);
  updateFps(world);
  drawFps(world);
});
