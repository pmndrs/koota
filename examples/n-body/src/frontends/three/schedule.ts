import { packBodies } from '../../graphics/systems';
import { schedule as simulation } from '../headless/schedule';
import { renderScene, syncInstances } from './systems';

export const schedule = [...simulation, packBodies, syncInstances, renderScene];
