import { packBodies } from '../../graphics/systems';
import { schedule as simulation } from '../headless/schedule';
import { syncInstances } from '../three/systems';

// React Three Fiber draws the scene after its useFrame callbacks.
export const schedule = [...simulation, packBodies, syncInstances];
