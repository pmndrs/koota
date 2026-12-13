import type { World } from 'koota';
import { feedBlackHoles } from './black-holes/accretion';
import { heatAroundBlackHoles } from './black-holes/feedback';
import { seedBlackHoles } from './black-holes/seeding';
import { sinkBlackHoles } from './black-holes/sinking';
import { kickBodies, moveBodies } from './bodies/motion';
import { coolGas } from './cooling/systems';
import { heatGas, updateGas } from './gas/systems';
import { updateGravity } from './gravity/systems';
import { enrichGas } from './stars/enrichment';
import { formStars } from './stars/formation';
import { explodeSupernovae } from './stars/supernovae';
import { advanceTime, assignSteps } from './time/steps';

/**
 * One run advances the simulation to the next time a body's step ends. Every body drifts, the
 * bodies whose step ended get new forces and finish their leapfrog kick, and the gas among them
 * cools and forms stars. Stars explode and black holes feed and heat their surroundings. Then each
 * active body starts a new step as long as its physics allows.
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
];

export function runSchedule(world: World) {
  for (const system of schedule) system(world);
}
