import type { World } from 'koota';
import { moveBodies, updateGravity } from './bodies/systems';
import { handleRepulse } from './repulsors/systems';
import { updateTime } from './time/systems';

export const schedule = [updateTime, updateGravity, handleRepulse, moveBodies];

// Takes the current time in milliseconds from any clock that only moves forward.
export function runSchedule(world: World, now: number) {
  for (const system of schedule) system(world, now);
}
