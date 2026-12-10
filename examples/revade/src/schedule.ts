import type { World } from 'koota';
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

export const schedule = [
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
  // Queries use the previous tick's cells. Movement publishes positions for the next tick.
  updateSpatialIndex,
  tickShields,
  tickExplosions,
];

// Takes the current time in milliseconds from any clock that only moves forward and runs every
// tick that has passed. The first time starts the clock.
export function runSchedule(world: World, now: number) {
  const ticks = updateTime(world, now);
  for (let i = 0; i < ticks; i++) {
    for (const system of schedule) system(world);
  }
}
