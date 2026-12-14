import { createActions, type Entity } from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { coolingActions } from '../cooling/actions';
import { gasActions } from '../gas/actions';
import { Gas } from '../gas/traits';
import { accrete } from './accretion';
import { HEATING_TEMPERATURE, SEED_MASS } from './config';
import { findDeepest } from './sinking';
import { nearestGas, survey } from './surroundings';
import { BlackHole, Outbursts } from './traits';

export const blackHoleActions = createActions((world) => ({
  seed(entity: Entity) {
    entity.remove(Gas);
    entity.add(BlackHole({ mass: SEED_MASS }));
  },

  sink(entity: Entity) {
    const target = findDeepest(world, entity);
    if (!target) return;
    const { x, y, z } = target;
    entity.set(Position, { x, y, z });
    entity.set(Velocity, target.entity.get(Velocity)!);
  },

  /**
   * The black hole's particle stands for it and the gas about to fall in. Once the black hole
   * outweighs its particle, the particle takes in the nearest gas particle whole, its mass and its
   * momentum, so the black hole's growth shows in gravity, Springel et al. 2005.
   */
  feed(entity: Entity, delta: number) {
    const hole = entity.get(BlackHole)!;
    const velocity = entity.get(Velocity)!;
    const neighbors = nearestGas(world, entity.get(Position)!);
    const gas = survey(world, neighbors, velocity);
    accrete(hole, gas, delta);
    entity.set(BlackHole, { ...hole, ...gas.inflow });

    const mass = entity.get(Mass)!.value;
    if (hole.mass <= mass || neighbors.length === 0) return;

    const nearest = neighbors[0].entity;
    const gained = nearest.get(Mass)!.value;
    const incoming = nearest.get(Velocity)!;
    const total = mass + gained;
    entity.set(Velocity, {
      x: velocity.x + (gained * (incoming.x - velocity.x)) / total,
      y: velocity.y + (gained * (incoming.y - velocity.y)) / total,
      z: velocity.z + (gained * (incoming.z - velocity.z)) / total,
    });
    entity.set(Mass, { value: total });
    nearest.destroy();
  },

  /**
   * Save enough energy to heat a whole particle. Hot gas can escape the center and slow the
   * inflow feeding the black hole before it radiates that energy, Booth & Schaye 2009.
   */
  heat(entity: Entity) {
    const hole = entity.get(BlackHole)!;
    const position = entity.get(Position)!;
    const gas = gasActions(world);
    const neighbors = nearestGas(world, position).map(({ entity }) => entity);
    const rise = coolingActions(world).energyToExpand(neighbors, HEATING_TEMPERATURE);
    let heated = false;

    while (neighbors.length > 0) {
      const pick = Math.floor(Math.random() * neighbors.length);
      const neighbor = neighbors[pick];
      const cost = neighbor.get(Mass)!.value * rise;
      if (hole.reservoir < cost) break;
      hole.reservoir -= cost;
      gas.heat(neighbor, rise);
      neighbors.splice(pick, 1);
      heated = true;
    }

    if (!heated) return;
    entity.set(BlackHole, hole);
    world.get(Outbursts)!.push(position);
  },
}));
