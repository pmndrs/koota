import { system } from 'koota';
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

const steps = [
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
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
