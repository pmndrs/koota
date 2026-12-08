import type { Entity, World } from 'koota';
import { Position, Velocity } from '../bodies/traits';
import { shortenGasStep, stepForKick } from '../gas/systems';
import { lastingEnergy } from '../cooling/systems';
import { Gas } from '../gas/traits';
import { ADIABATIC_INDEX } from '../units';
import { HEATING_TEMPERATURE } from './config';
import { survey } from './surroundings';
import { BlackHole, Outbursts } from './traits';

/**
 * Feedback energy builds up until it can heat a whole gas particle by HEATING_TEMPERATURE, then
 * heats one chosen at random among the black hole's neighbors. Spreading the same energy over all
 * of them would warm them only to where they radiate it straight away, so the heating would do
 * nothing. Gas this hot rises out of the center and stops the inflow that fed the black hole, so
 * a black hole regulates its own growth, Booth & Schaye 2009.
 */
function heat(world: World, entity: Entity) {
  const hole = entity.get(BlackHole)!;
  const position = entity.get(Position)!;
  const gas = survey(world, position, entity.get(Velocity)!);
  const neighbors = gas.neighbors;
  let density = 0;
  let smoothing = 0;
  let metals = 0;
  for (const neighbor of neighbors) {
    density += neighbor.density;
    smoothing += neighbor.smoothing;
    metals += neighbor.metals;
  }
  const count = Math.max(neighbors.length, 1);
  const rise = lastingEnergy(density / count, smoothing / count, metals / count, HEATING_TEMPERATURE);
  let heated = false;

  while (neighbors.length > 0) {
    const pick = Math.floor(Math.random() * neighbors.length);
    const neighbor = neighbors[pick];
    if (hole.reservoir < neighbor.mass * rise) break;
    hole.reservoir -= neighbor.mass * rise;
    const energy = neighbor.energy + rise;
    neighbor.entity.set(Gas, { ...neighbor.entity.get(Gas)!, energy });
    // The particle's sound speed leaps, so its step must be short enough to follow it
    const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
    shortenGasStep(world, neighbor.entity, stepForKick(neighbor.smoothing, sound));
    neighbors.splice(pick, 1);
    heated = true;
  }

  entity.set(BlackHole, hole);
  if (heated) world.get(Outbursts)!.push({ x: position.x, y: position.y, z: position.z });
}

export function heatAroundBlackHoles(world: World) {
  world.get(Outbursts)!.length = 0;
  for (const entity of world.query(BlackHole, Position, Velocity).toArray()) heat(world, entity);
}
