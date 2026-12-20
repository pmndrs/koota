import { system } from 'koota';
import { moveBodies, updateGravity } from './bodies/systems';
import { handleRepulse } from './repulsors/systems';
import { updateTime } from './time/systems';

const steps = [updateTime, updateGravity, handleRepulse, moveBodies];

// Takes the current time in milliseconds from any clock that only moves forward.
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
