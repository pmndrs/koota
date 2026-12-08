import { packParticles } from '../../graphics/systems';
import { particleSystems } from '../../particles/systems';
import { updateTime } from '../../time/systems';
import { renderScene, syncPoints } from './systems';

export const schedule = [updateTime, ...particleSystems, packParticles, syncPoints, renderScene];
