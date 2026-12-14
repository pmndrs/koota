import { createWorld as createKootaWorld } from 'koota';
import { Outbursts } from './black-holes/traits';
import { GasForces, GasParticles, GasSteps } from './gas/traits';
import { GasKernels, GasNeighbors } from './gas/tree/traits';
import { Drift } from './gravity/traits';
import { GravityMasses, GravityTargets } from './gravity/tree/traits';
import { SpatialOrder, TreePoints } from './space/traits';
import { Supernovae } from './stars/traits';
import { Pace, Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, Pace, Drift, Supernovae, Outbursts);
  world.spawn(TreePoints, SpatialOrder, GravityMasses, GravityTargets);
  world.spawn(TreePoints, SpatialOrder, GasKernels, GasNeighbors, GasParticles, GasForces, GasSteps);
  return world;
}
