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
} from './balls/systems';
import { updateScaleSpring } from './springs/systems';
import { updateTime } from './time/systems';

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

// Takes the current time in milliseconds from any clock that only moves forward.
export function runSchedule(world: World, now: number) {
  for (const system of schedule) system(world, now);
}
