import { createWorld, type World } from 'koota';
import { moveBodies } from './bodies/motion';
import { seedBlackHoles } from './black-holes/seeding';
import { accreteGas, mergeBlackHoles, sinkBlackHoles } from './black-holes/systems';
import { initializeCosmos } from './cosmos/initialization';
import { updateGas } from './gas/systems';
import { updateGravity } from './gravity/systems';
import { Time } from './shared';
import { formStars } from './stars/formation';
import { explodeSupernovae } from './stars/supernovae';
import { Supernovae } from './stars/traits';

export function createFormationWorld() {
  const world = createWorld();
  world.add(Time, Supernovae);
  initializeCosmos(world);
  return world;
}

/** Advances the simulation one fixed step, which keeps it stable whatever the frame rate. */
export function stepFormation(world: World) {
  const delta = 0.004;
  world.set(Time, { delta, elapsed: world.get(Time)!.elapsed + delta });

  updateGravity(world);
  updateGas(world);
  formStars(world);
  explodeSupernovae(world);
  seedBlackHoles(world);
  accreteGas(world);
  sinkBlackHoles(world);
  mergeBlackHoles(world);
  moveBodies(world);
}
