import { frame } from '@koota/wasm';
import type { World } from 'koota';
import {
  updateTime,
  updateTimers,
  updateDragging,
  applyFriction,
  moveBodies,
  updateBallCollision,
  collideWithWalls,
  updateIdleStatus,
  updateIdleWobble,
  updateScaleSpring,
} from './balls/systems';

export const simulate = frame<World>(
  updateTime,
  updateTimers,
  updateDragging,
  applyFriction,
  moveBodies,
  updateBallCollision,
  collideWithWalls,
  updateIdleStatus,
  updateIdleWobble,
  updateScaleSpring
);
