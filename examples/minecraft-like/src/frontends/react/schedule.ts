import { schedule as simulation } from '../headless/schedule';
import { syncRisingBlocks, syncTransforms } from './systems';
export const schedule = [...simulation, syncTransforms, syncRisingBlocks];
