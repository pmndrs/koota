import { system } from 'koota';
import {
  applyFlutter,
  applyGravity,
  markExpiredParticles,
  moveParticles,
  recycleParticles,
  refillParticles,
  updateShimmer,
} from './particles/systems';
import { updateTime } from './time/systems';

const steps = [
  updateTime,
  applyGravity,
  applyFlutter,
  updateShimmer,
  moveParticles,
  markExpiredParticles,
  recycleParticles,
  refillParticles,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
