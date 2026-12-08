import { packParticles } from '../../graphics/systems';
import { particleSystems } from '../../particles/systems';
import { updateTime } from '../../time/systems';
import { renderParticles, uploadParticles } from './systems';

export const schedule = [
  updateTime,
  ...particleSystems,
  packParticles,
  uploadParticles,
  renderParticles,
];
