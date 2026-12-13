import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { renderParticles, uploadParticles } from './systems';

export const schedule = [...appSchedule, uploadParticles, renderParticles, updateFps, drawFps];
