import { createWorld as createKootaWorld } from 'koota';
import { Outbursts } from './black-holes/traits';
import { GasTree } from './gas/tree/traits';
import { Drift } from './gravity/traits';
import { GravityTree } from './gravity/tree/traits';
import { Measurements } from './measurements/traits';
import { Supernovae } from './stars/traits';
import { Pace, Time } from './time/traits';
import { Tree } from './tree/traits';

export function createWorld() {
  const world = createKootaWorld();
  world.add(Time, Pace, Drift, Supernovae, Outbursts, Measurements);
  world.spawn(Tree, GravityTree);
  world.spawn(Tree, GasTree);
  return world;
}
