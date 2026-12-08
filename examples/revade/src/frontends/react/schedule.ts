import { runSchedule as advanceSimulation } from '../headless/schedule';
import { syncThreeTransforms } from './systems';

export const schedule = [advanceSimulation, syncThreeTransforms];
