import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { syncBallTransform } from './systems';

export const schedule = [...appSchedule, syncBallTransform, updateFps, drawFps];
