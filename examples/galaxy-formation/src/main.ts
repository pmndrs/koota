import { createWorld, type World } from 'koota';
import { kickBodies, moveBodies } from './bodies/motion';
import { feedBlackHoles } from './black-holes/accretion';
import { heatAroundBlackHoles } from './black-holes/feedback';
import { seedBlackHoles } from './black-holes/seeding';
import { sinkBlackHoles } from './black-holes/sinking';
import { Outbursts } from './black-holes/traits';
import { coolGas } from './cooling/systems';
import { initializeCosmos } from './cosmos/initialization';
import { heatGas, updateGas } from './gas/systems';
import { updateGravity } from './gravity/systems';
import { formStars } from './stars/formation';
import { enrichGas } from './stars/enrichment';
import { explodeSupernovae } from './stars/supernovae';
import { Supernovae } from './stars/traits';
import { advanceTime, assignSteps } from './time/steps';
import { Time } from './time/traits';

export function createFormationWorld() {
  const world = createWorld();
  world.add(Time, Supernovae, Outbursts);
  initializeCosmos(world);
  return world;
}

/**
 * Advances the simulation to the next time a body's step ends. Every body drifts, the bodies whose
 * step ended get new forces and finish their leapfrog kick, and the gas among them cools and forms
 * stars. Stars explode and black holes feed and heat their surroundings. Then each active body
 * starts a new step as long as its physics allows.
 */
export function stepFormation(world: World) {
  advanceTime(world);
  moveBodies(world);

  updateGravity(world);
  updateGas(world);
  kickBodies(world);
  heatGas(world);

  coolGas(world);
  formStars(world);
  explodeSupernovae(world);
  enrichGas(world);
  seedBlackHoles(world);
  sinkBlackHoles(world);
  feedBlackHoles(world);
  heatAroundBlackHoles(world);

  assignSteps(world);
  kickBodies(world);
  heatGas(world);
}
