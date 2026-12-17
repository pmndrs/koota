import { type Entity, Global, R, Self, type World } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { coolingActions } from '../cooling/actions';
import { gasActions } from '../gas/actions';
import { Gas } from '../gas/traits';
import { Time } from '../time/traits';
import { accrete } from './accretion';
import { blackHoleActions } from './actions';
import { HEATING_TEMPERATURE } from './config';
import { findDeepest } from './sinking';
import { nearestGas, survey } from './surroundings';
import { BlackHole, Outbursts } from './traits';

/**
 * Cosmological simulations seed a black hole in the densest gas of each halo heavier than 10^10/h
 * solar masses that has none, Schaye et al. 2015. This halo is far heavier, so it gets one at once.
 */
export function seedBlackHoles(world: World) {
  if (world.queryFirst(BlackHole)) return;
  let densest: Entity | undefined;
  let most = 0;
  world.query(R(Gas), Self).each(({ density }, entity) => {
    if (density <= most) return;
    most = density;
    densest = entity;
  });
  if (densest) blackHoleActions(world).seed(densest);
}

/** Moves each black hole onto the neighbor deepest in the potential and gives it that motion. */
export function sinkBlackHoles(world: World) {
  const velocities = world.query(R(Velocity));
  world
    .query(BlackHole, Position, Velocity, Mass)
    .select(Position, Velocity, R(Mass), Self)
    .each((position, velocity, mass, entity) => {
      const deepest = findDeepest(world, entity, position, mass.value);
      if (!deepest) return;
      const moving = velocities.get(deepest.entity);
      position.x = deepest.x;
      position.y = deepest.y;
      position.z = deepest.z;
      velocity.x = moving.x;
      velocity.y = moving.y;
      velocity.z = moving.z;
    });
}

/**
 * The black hole's particle stands for it and the gas about to fall in. Once the black hole
 * outweighs its particle, the particle takes in the nearest gas particle whole, its mass and its
 * momentum, so the black hole's growth shows in gravity, Springel et al. 2005.
 */
export function feedBlackHoles(world: World) {
  const bodies = world.query(R(Mass, Velocity));
  world
    .query(BlackHole, Velocity, Mass, R(Position, Global(Time)))
    .each((hole, velocity, mass, position, { delta }) => {
      const neighbors = nearestGas(world, position);
      const gas = survey(world, neighbors, velocity);
      accrete(hole, gas, delta);
      hole.inflowRate = gas.inflow.inflowRate;
      hole.inflowRadius = gas.inflow.inflowRadius;
      hole.inflowSpeed = gas.inflow.inflowSpeed;
      hole.gasRotation.write(gas.inflow.gasRotation);
      hole.inflowPattern.write(gas.inflow.inflowPattern);
      if (hole.mass <= mass.value || neighbors.length === 0) return;

      const nearest = neighbors[0].entity;
      const [gained, incoming] = bodies.get(nearest);
      const total = mass.value + gained.value;
      velocity.x += (gained.value * (incoming.x - velocity.x)) / total;
      velocity.y += (gained.value * (incoming.y - velocity.y)) / total;
      velocity.z += (gained.value * (incoming.z - velocity.z)) / total;
      mass.value = total;
      nearest.destroy();
    });
}

/**
 * Save enough energy to heat a whole particle. Hot gas can escape the center and slow the
 * inflow feeding the black hole before it radiates that energy, Booth & Schaye 2009.
 */
export function heatAroundBlackHoles(world: World) {
  const outbursts = world.get(Outbursts)!;
  outbursts.length = 0;
  const gas = gasActions(world);
  const masses = world.query(R(Mass));
  world.query(BlackHole, R(Position)).each((hole, { x, y, z }) => {
    const at = { x, y, z };
    const neighbors = nearestGas(world, at).map(({ entity }) => entity);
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
}
