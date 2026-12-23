import { system } from 'koota';
import { updateBullets } from './bullets/systems';
import {
  destroyDying,
  explodeDyingEnemies,
  hitEnemies,
  pushEnemies,
  tickExplosions,
  tickShields,
} from './combat/systems';
import { avoidNeighbors, followTargets, spawnEnemies } from './enemies/systems';
import { updateAutoRotate, updateMovement } from './motion/systems';
import { firePlayerGun, steerPlayer } from './player/systems';
import { updateSpatialIndex } from './spatial/systems';
import { updateTime } from './time/systems';

const steps = [
  updateTime,
  spawnEnemies,
  followTargets,
  avoidNeighbors,
  steerPlayer,
  pushEnemies,
  firePlayerGun,
  updateMovement,
  updateBullets,
  hitEnemies,
  explodeDyingEnemies,
  destroyDying,
  updateAutoRotate,
  // Queries use the previous step's cells. Movement publishes positions for the next step.
  updateSpatialIndex,
  tickShields,
  tickExplosions,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
