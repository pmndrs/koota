import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { renderBoids, uploadBoids } from './systems';

export const schedule = [...appSchedule, uploadBoids, renderBoids, updateFps, drawFps];
