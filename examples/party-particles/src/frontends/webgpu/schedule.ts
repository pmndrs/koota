import { drawFps, updateFps } from '@examples/fps';
import { packParticles } from '../../graphics/systems';
import { schedule as appSchedule } from '../../schedule';
import { renderParticles, uploadParticles } from './systems';

export const schedule = [
  ...appSchedule,
  packParticles,
  uploadParticles,
  renderParticles,
  updateFps,
  drawFps,
];
