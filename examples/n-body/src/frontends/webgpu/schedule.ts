import { packBodies } from '../../graphics/systems';
import { schedule as simulation } from '../headless/schedule';
import { renderBodies, uploadBodies } from './systems';

export const schedule = [...simulation, packBodies, uploadBodies, renderBodies];
