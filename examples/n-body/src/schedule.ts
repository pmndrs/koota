import { system } from 'koota';
import { applyGravity, moveBodies } from './bodies/systems';
import { fadeRepulsors, repulseBodies } from './repulsors/systems';
import { updateTime } from './time/systems';

const steps = [updateTime, applyGravity, fadeRepulsors, repulseBodies, moveBodies];

// Takes the current time in milliseconds from any clock that only moves forward.
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
