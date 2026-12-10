import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { renderScene, syncInstances } from './systems';

export const schedule = [...appSchedule, syncInstances, renderScene, updateFps, drawFps];
