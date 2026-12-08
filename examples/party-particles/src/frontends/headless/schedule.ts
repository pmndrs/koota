import type { World } from 'koota';
import { particleSystems } from '../../particles/systems';
import { updateTime } from '../../time/systems';

export const schedule = [updateTime, ...particleSystems];

export function runSchedule(world: World) {
  for (const system of schedule) system(world);
}
