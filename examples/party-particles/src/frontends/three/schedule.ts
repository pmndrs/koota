import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { renderScene, syncPoints } from './systems';

export const schedule = [...appSchedule, syncPoints, renderScene, updateFps, drawFps];
