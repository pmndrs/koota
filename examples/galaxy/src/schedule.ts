import type { World } from 'koota';
import {
  feedBlackHoles,
  heatAroundBlackHoles,
  seedBlackHoles,
  sinkBlackHoles,
} from './black-holes/systems';
import { kickBodies, moveBodies } from './bodies/systems';
import { coolGas } from './cooling/systems';
import { heatGas, updateGas } from './gas/systems';
import { updateGravity } from './gravity/systems';
import { measureGalaxy } from './measurements/systems';
import { settleStars } from './nucleus/systems';
import { enrichGas, explodeSupernovae, formStars } from './stars/systems';
import { advanceTime, assignSteps, updateTime } from './time/systems';
import { Clock, Pace, Time } from './time/traits';

/**
 * One run advances the simulation to the next time a body's step ends. Every body drifts, the
 * bodies whose step ended get new forces and finish their leapfrog kick, and the gas among them
 * cools and forms stars. The nucleus estimates unresolved orbits without moving the bodies.
 * Stars explode and black holes feed and heat their surroundings.
 * Then each active body starts a new step as long as its physics allows. Last, the galaxy as a
 * whole is measured when a measurement is due.
 */
export const schedule = [
  advanceTime,
  moveBodies,

  updateGravity,
  updateGas,
  kickBodies,
  heatGas,

  coolGas,
  formStars,
  // Reads the stars formed this step before they age
  settleStars,
  explodeSupernovae,
  enrichGas,
  seedBlackHoles,
  // Reads the potential from the tree gravity built this step
  sinkBlackHoles,
  feedBlackHoles,
  heatAroundBlackHoles,

  assignSteps,
  kickBodies,
  heatGas,

  measureGalaxy,
];

/**
 * Run whole steps until the galaxy catches up. A step can overshoot, so the next call waits
 * for the clock to catch up. A frontend with a frame budget can drop time it could not cover.
 */
export function runSteps(world: World, systems: typeof schedule, hasTime?: () => boolean) {
  const pace = world.get(Pace)!;
  if (pace.seconds === 0 || world.query(Clock).length === 0) return { stepped: false, behind: false };
  const asked = pace.seconds * pace.speed;
  const start = world.get(Time)!.elapsed;
  pace.owed += asked;

  // The first step initializes forces at time zero, so elapsed time alone misses it.
  let stepped = false;
  let covered = 0;
  while (covered < pace.owed && (!hasTime || hasTime())) {
    for (const system of systems) system(world);
    covered = world.get(Time)!.elapsed - start;
    stepped = true;
  }

  // A slow step can also overshoot. Keep that credit even if the budget ran out.
  const balance = pace.owed - covered;
  const dropped = Math.max(balance, 0);
  pace.owed = Math.min(balance, 0);
  pace.rate += ((asked - dropped) / pace.seconds - pace.rate) * (1 - Math.exp(-pace.seconds));
  world.set(Pace, pace);
  return { stepped, behind: dropped > 0 };
}

/** Supply a monotonic timestamp in milliseconds, or omit it to take one adaptive step. */
export function runSchedule(world: World, now?: number) {
  if (now === undefined) {
    for (const system of schedule) system(world);
    return;
  }
  updateTime(world, now);
  runSteps(world, schedule);
}
