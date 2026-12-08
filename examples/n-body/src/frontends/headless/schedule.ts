import type { World } from 'koota';
import { moveBodies, updateGravity } from '../../bodies/systems';
import { handleRepulse } from '../../repulsors/systems';
import { updateTime } from '../../time/systems';

export const schedule = [updateTime, updateGravity, handleRepulse, moveBodies];

export function runSchedule(world: World) {
  for (const system of schedule) system(world);
}
