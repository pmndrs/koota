import { type Entity, R, Self, type World, system } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { coolingActions } from '../cooling/actions';
import { gasActions } from '../gas/actions';
import { Gas } from '../gas/traits';
import { Time } from '../time/traits';
import { accrete } from './accretion';
import { blackHoleActions } from './actions';
import { HEATING_TEMPERATURE } from './config';
import { applyFriction } from './friction';
import { findDeepest, shouldReposition } from './sinking';
import { survey } from './surroundings';
import { BlackHole, Outbursts } from './traits';

/**
 * Cosmological simulations seed a black hole in the densest gas of each halo heavier than 10^10/h
 * solar masses that has none, Schaye et al. 2015. This halo is far heavier, so it gets one at once.
 */
export const seedBlackHoles = system((world) => {
  if (world.queryFirst(BlackHole)) return;
  let densest: Entity | undefined;
  let most = 0;
  world.query(R(Gas), Self).each(({ density }, entity) => {
    if (density <= most) return;
    most = density;
    densest = entity;
  });
  if (densest) blackHoleActions(world).seed(densest);
});

/** Pin only a lone seed without a bound stellar population. */
export const sinkBlackHoles = system((world) => {
  const hole = world.queryFirst(BlackHole)?.get(BlackHole);
  if (!hole) return;
  if (!shouldReposition(hole, world.query(BlackHole).length)) {
    applyFriction(world);
    return;
  }
  const neighbors = world.query(R(Position, Velocity));
  world
    .query(BlackHole, Position, Velocity, Mass)
    .select(Position, Velocity, Self)
    .each((position, velocity, entity) => {
      const deepest = findDeepest(world, entity, position);
      if (!deepest) return;
      const [target, moving] = neighbors.get(deepest);
      position.x = target.x;
      position.y = target.y;
      position.z = target.z;
      velocity.x = moving.x;
      velocity.y = moving.y;
      velocity.z = moving.z;
    });
});

/**
 * Springel, Di Matteo & Hernquist (2005) distinguish the accreting hole's mass from
 * the particle mass used for gravity. https://arxiv.org/abs/astro-ph/0411108
 * The seed carries its original gas particle. Once that reserve is used up, this model
 * transfers fractional cloud mass and momentum instead of swallowing whole particles
 * stochastically. A manually placed hole starts with no gas reserve.
 */
export const feedBlackHoles = system((world) => {
  sampleFeeding(world, world.get(Time)!.delta);
});

/** Remeasure the available gas after an edit without advancing the flow or transferring mass. */
export const refreshFeeding = system((world) => {
  gasActions(world).refreshTree(true);
  sampleFeeding(world);
});

function sampleFeeding(world: World, delta?: number) {
  const bodies = world.query(Mass, R(Velocity));
  world.query(BlackHole, Velocity, Mass, R(Position)).each((hole, velocity, mass, position) => {
    const neighbors = gasActions(world).nearest(position);
    const gas = survey(world, neighbors, velocity);
    accrete(hole, gas, delta ?? 0, mass.value);
    hole.gasDensity = gas.density;
    hole.inflowRate = gas.inflow.inflowRate;
    hole.inflowRadius = gas.inflow.inflowRadius;
    hole.inflowSpeed = gas.inflow.inflowSpeed;
    hole.gasRotation.write(gas.inflow.gasRotation);
    hole.inflowPattern.write(gas.inflow.inflowPattern);
    if (delta === undefined) return;

    // Integrate v/r for every hole, including steps between snapshots. Average
    // the orientation over one crossing time of the surveyed gas.
    const step = hole.inflowRadius > 0 ? delta / hole.inflowRadius : 0;
    hole.inflowPhase += step * hole.inflowSpeed;
    hole.inflowRotation += step * hole.gasRotation.$1;
    const speed = Math.hypot(...gas.inflow.gasRotation, hole.inflowSpeed);
    const tilt = -Math.expm1(-step * speed);
    for (let i = 0; i < 3; i++) {
      const spin = speed > 0 ? gas.inflow.gasRotation[i] / speed : 0;
      const current = hole.circulation.at(i);
      hole.circulation.set(i, current + (spin - current) * tilt);
    }
    for (const { entity } of neighbors) {
      if (hole.mass <= mass.value) break;
      const [cloud, incoming] = bodies.get(entity);
      // The debit is visible to companions immediately, even when destruction is deferred.
      const take = Math.min(hole.mass - mass.value, cloud.value);
      if (take <= 0) continue;
      cloud.value -= take;
      mass.value += take;
      const share = take / mass.value;
      velocity.x += share * (incoming.x - velocity.x);
      velocity.y += share * (incoming.y - velocity.y);
      velocity.z += share * (incoming.z - velocity.z);
      if (!cloud.value) entity.destroy();
    }
  });
}

/**
 * Save enough energy to heat a whole particle. Hot gas can escape the center and slow the
 * inflow feeding the black hole before it radiates that energy, Booth & Schaye 2009.
 */
export const heatAroundBlackHoles = system((world) => {
  const outbursts = world.get(Outbursts)!;
  outbursts.length = 0;
  const gas = gasActions(world);
  const masses = world.query(R(Mass));
  world.query(BlackHole, R(Position)).each((hole, { x, y, z }) => {
    const at = { x, y, z };
    const neighbors = gas.nearest(at).map(({ entity }) => entity);
    const rise = coolingActions(world).energyToExpand(neighbors, HEATING_TEMPERATURE);
    let heated = false;

    while (neighbors.length > 0) {
      const pick = Math.floor(Math.random() * neighbors.length);
      const neighbor = neighbors[pick];
      const cost = masses.get(neighbor).value * rise;
      if (hole.reservoir < cost) break;
      hole.reservoir -= cost;
      gas.heat(neighbor, rise);
      neighbors.splice(pick, 1);
      heated = true;
    }
    if (heated) outbursts.push(at);
  });
});
