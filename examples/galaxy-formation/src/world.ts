import { createWorld as createKootaWorld } from 'koota';
import { Outbursts } from './black-holes/traits';
import { GasTree } from './gas/traits';
import { Drift, GravityTree } from './gravity/traits';
import { Supernovae } from './stars/traits';
import { Pace, Time } from './time/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, Pace, GravityTree, Drift, GasTree, Supernovae, Outbursts);
  return world;
}
