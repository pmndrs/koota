import type { Entity, World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { kernel, NEIGHBORS } from '../gas/kernel';
import { Gas } from '../gas/traits';
import { findAround, found, gasTree } from '../gas/tree';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { Star } from './traits';

/**
 * The share of a cluster's birth mass its stars have shed by an age in megayears, through winds,
 * supernovae and planetary nebulae, for a Chabrier initial mass function. A fifth is gone within
 * 30 million years and half within 10 billion, Leitner & Kravtsov 2011.
 */
function shed(age: number) {
  return 0.046 * Math.log(age / 0.276 + 1);
}

/**
 * Type Ia supernovae a cluster has had per solar mass of birth mass by an age in megayears. White
 * dwarfs pulled over the Chandrasekhar mass by a companion explode after an exponential spread of
 * delays, Schaye et al. 2015, near the observed 2 per 1000 solar masses, Maoz & Mannucci 2012.
 */
function typeIa(age: number) {
  return 2e-3 * (1 - Math.exp(-age / 2000));
}

const step = { now: 0 };
const weights: number[] = [];
const receivers: Entity[] = [];

function enrich(world: World, star: Entity) {
  const clock = star.get(Clock)!;
  if (clock.end !== step.now) return;
  const record = star.get(Star)!;
  const before = Math.max(record.age - (clock.end - clock.start) * TICK, 0);
  const returned = record.birthMass * (shed(record.age) - shed(before));
  const explosions = record.birthMass * (typeIa(record.age) - typeIa(before));
  // The returned gas carries the metals the stars were born with, and the new ones they made,
  // 0.06 of the mass left in stars for every mass returned, 0.445, Vincenzo et al. 2016. Each
  // Type Ia supernova blows its 1.4 solar mass white dwarf apart as iron and other metals
  const ejected = returned + 1.4 * explosions;
  const metals = returned * (record.metals + (0.06 * (1 - 0.445)) / 0.445) + 1.4 * explosions;
  if (ejected <= 0) return;

  const position = star.get(Position)!;
  const radius = findAround(position.x, position.y, position.z, NEIGHBORS, 0.5);
  const gas = world.query(Gas);
  weights.length = 0;
  receivers.length = 0;
  let total = 0;
  for (let n = 0; n < found.count; n++) {
    const i = found.indices[n];
    const entity = gasTree.entities[i];
    // The tree was built at the start of the step, and some of its gas has since formed stars
    if (!gas.has(entity)) continue;
    const r = Math.hypot(
      gasTree.x[i] - position.x,
      gasTree.y[i] - position.y,
      gasTree.z[i] - position.z
    );
    // Gas at the edge of the search gets a little, so the shares never all vanish
    const weight = kernel(r, radius * 1.01);
    weights.push(weight);
    receivers.push(entity);
    total += weight;
  }
  if (total === 0) return;

  const velocity = star.get(Velocity)!;
  for (let n = 0; n < receivers.length; n++) {
    const entity = receivers[n];
    const share = weights[n] / total;
    const mass = entity.get(Mass)!.value;
    const gained = ejected * share;
    const gasRecord = entity.get(Gas)!;
    const own = entity.get(Velocity)!;
    const sum = mass + gained;
    // The ejecta carry the star's motion, so momentum is conserved
    entity.set(Velocity, {
      x: (own.x * mass + velocity.x * gained) / sum,
      y: (own.y * mass + velocity.y * gained) / sum,
      z: (own.z * mass + velocity.z * gained) / sum,
    });
    entity.set(Gas, { ...gasRecord, metals: (gasRecord.metals * mass + metals * share) / sum });
    entity.set(Mass, { value: sum });
  }
  star.set(Mass, { value: star.get(Mass)!.value - ejected });
}

/**
 * Stars return mass and metals to the gas around them as they age, shared by the kernel the gas
 * is smoothed with. Stars whose step ended return what they shed over it. Returned gas fuels later
 * star formation, and its metals let the gas cool faster and form stars at lower density.
 */
export function enrichGas(world: World) {
  step.now = world.get(Time)!.now;
  for (const star of world.query(Star, Clock, Position, Velocity, Mass).toArray()) {
    enrich(world, star);
  }
}
