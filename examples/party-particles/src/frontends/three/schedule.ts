import { drawFps, updateFps } from '@examples/fps';
import { packParticles } from '../../graphics/systems';
import { schedule as appSchedule } from '../../schedule';
import { renderScene, syncPoints } from './systems';

export const schedule = [...appSchedule, packParticles, syncPoints, renderScene, updateFps, drawFps];
