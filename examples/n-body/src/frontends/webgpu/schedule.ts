import { drawFps, updateFps } from '@examples/fps';
import { packBodies } from '../../graphics/systems';
import { schedule as appSchedule } from '../../schedule';
import { renderBodies, uploadBodies } from './systems';

export const schedule = [...appSchedule, packBodies, uploadBodies, renderBodies, updateFps, drawFps];
