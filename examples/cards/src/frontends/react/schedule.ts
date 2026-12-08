import { schedule as simulation } from '../headless/schedule';
import { drawSpellArt } from './spell-art/systems';
import { syncToDOM } from './systems';

export const schedule = [...simulation, syncToDOM, drawSpellArt];
