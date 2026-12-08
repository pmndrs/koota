import { schedule as simulation } from '../headless/schedule';
import { syncBallTransform } from './systems';

export const schedule = [...simulation, syncBallTransform];
