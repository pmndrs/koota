import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { syncRisingBlocks, syncTransforms } from './systems';

export const schedule = [...appSchedule, syncTransforms, syncRisingBlocks, updateFps, drawFps];
