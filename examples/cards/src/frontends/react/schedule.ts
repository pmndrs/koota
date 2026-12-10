import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { drawSpellArt } from './spell-art/systems';
import { syncToDOM } from './systems';

export const schedule = [...appSchedule, syncToDOM, drawSpellArt, updateFps, drawFps];
