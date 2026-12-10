import { drawFps, updateFps } from '@examples/fps';
import { runSchedule } from '../../schedule';
import { syncThreeTransforms } from './systems';

export const schedule = [runSchedule, syncThreeTransforms, updateFps, drawFps];
