import { drawFps, updateFps } from '@examples/fps';
import { packBodies } from '../../graphics/systems';
import { schedule as appSchedule } from '../../schedule';
import { renderScene, syncInstances } from './systems';

export const schedule = [...appSchedule, packBodies, syncInstances, renderScene, updateFps, drawFps];
