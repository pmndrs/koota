import { flush, frame } from '@koota/wasm';
import type { World } from 'koota';
import { applyInput } from './systems/apply-input.rs';
import { dampPlayerMovement } from './systems/damp-player-movement.rs';
import { destroyDying } from './systems/destroy-dying.rs';
import { explodeDyingEnemies } from './systems/explode-dying-enemies.rs';
import { followPlayer } from './systems/follow-player.rs';
import { handleShooting } from './systems/handle-shooting.rs';
import { pollKeyboard } from './systems/poll-keyboard.rs';
import { pushEnemies } from './systems/push-enemies.rs';
import { spawnEnemies } from './systems/spawn-enemies.rs';
import { tickExplosion } from './systems/tick-explosion.rs';
import { tickShieldVisibility } from './systems/tick-shield-visibility.rs';
import { updateAutoRotate } from './systems/update-auto-rotate.rs';
import { updateAvoidance } from './systems/update-avoidance.rs';
import { updateBulletCollisions } from './systems/update-bullet-collisions.rs';
import { updateBullets } from './systems/update-bullet.rs';
import { updateMovement } from './systems/update-movement.rs';
import { updateSpatialHashing } from './systems/update-spatial-hashing.rs';
import { updateTime } from './systems/update-time.rs';

// Apply hit commands before the explosion and destruction systems.
export const simulate = frame<World>(
  updateTime,
  pollKeyboard,
  spawnEnemies,
  updateSpatialHashing,
  followPlayer,
  updateAvoidance,
  applyInput,
  dampPlayerMovement,
  pushEnemies,
  handleShooting,
  updateMovement,
  updateBullets,
  updateBulletCollisions,
  flush,
  explodeDyingEnemies,
  destroyDying,
  updateAutoRotate,
  tickShieldVisibility,
  tickExplosion
);
