import { schedule as simulation } from '../headless/schedule';
import { renderScene, syncInstances } from './systems';

export const schedule = [...simulation, syncInstances, renderScene];
