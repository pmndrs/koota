import { R, type World } from 'koota';
import { Gas } from '../gas/traits';
import { TICK } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { cool } from './rates';

/**
 * Gas whose step ended radiates and absorbs heat over that step, toward the temperature where
 * the two balance. Cooling time in dense gas can be far shorter than a step, so the energy is
 * solved for implicitly, the energy the gas ends the step with sets the rate it changed at, the
 * way GADGET does, Katz et al. 1996.
 */
export function coolGas(world: World) {
  const { now } = world.get(Time)!;
  world.query(Gas, R(Clock)).eachTable(({ energy, density, metals }, { start, end }, { count }) => {
    for (let row = 0; row < count; row++) {
      if (end[row] !== now) continue;
      energy[row] = cool((end[row] - start[row]) * TICK, energy[row], density[row], metals[row]);
    }
  });
}
