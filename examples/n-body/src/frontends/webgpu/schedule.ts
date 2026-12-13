import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { renderBodies, uploadBodies } from './systems';

export const schedule = [...appSchedule, uploadBodies, renderBodies, updateFps, drawFps];
