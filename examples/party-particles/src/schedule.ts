import type { World } from 'koota';
import {
  applyGravity,
  markExpiredParticles,
  moveParticles,
  recycleParticles,
  refillParticles,
} from './particles/systems';
import { updateTime } from './time/systems';

export const schedule = [
  updateTime,
  applyGravity,
  moveParticles,
  markExpiredParticles,
  recycleParticles,
  refillParticles,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export function runSchedule(world: World, now: number) {
  for (const system of schedule) system(world, now);
}
