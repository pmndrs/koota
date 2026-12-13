import { drawFps, updateFps } from '@examples/fps';
import { schedule as appSchedule } from '../../schedule';
import { syncInstances } from '../three/systems';

// React Three Fiber draws the scene after its useFrame callbacks.
export const schedule = [...appSchedule, syncInstances, updateFps, drawFps];
