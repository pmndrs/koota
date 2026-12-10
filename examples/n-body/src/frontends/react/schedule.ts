import { drawFps, updateFps } from '@examples/fps';
import { packBodies } from '../../graphics/systems';
import { schedule as appSchedule } from '../../schedule';
import { syncInstances } from '../three/systems';

// React Three Fiber draws the scene after its useFrame callbacks.
export const schedule = [...appSchedule, packBodies, syncInstances, updateFps, drawFps];
