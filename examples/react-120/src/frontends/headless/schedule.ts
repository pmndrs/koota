import type { World } from 'koota';
import {
  applyFriction,
  collideWithWalls,
  moveBodies,
  tickWobbleCooldowns,
  updateBallCollision,
  updateDragging,
  updateIdleStatus,
  updateIdleWobble,
} from '../../balls/systems';
import { updateScaleSpring } from '../../springs/systems';
import { updateTime } from '../../time/systems';

export const schedule = [
  updateTime,
  updateDragging,
  applyFriction,
  moveBodies,
  updateBallCollision,
  collideWithWalls,
  updateIdleStatus,
  tickWobbleCooldowns,
  updateIdleWobble,
  updateScaleSpring,
];

export function runSchedule(world: World) {
  for (const system of schedule) system(world);
}
