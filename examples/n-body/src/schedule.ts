import type { World } from 'koota';
import { moveBodies, updateGravity } from './bodies/systems';
import { handleRepulse } from './repulsors/systems';
import { updateTime } from './time/systems';

export function runSchedule(world: World) {
  updateTime(world);
  updateGravity(world);
  handleRepulse(world);
  moveBodies(world);
}
