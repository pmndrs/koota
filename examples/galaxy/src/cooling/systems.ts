import { type Cursor, R, type ReadonlyCursor, system } from 'koota';
import { Gas } from '../gas/traits';
import { TICK } from '../time/steps';
import { Active, Clock } from '../time/traits';
import { cool } from './rates';

/**
 * Gas whose step ended radiates and absorbs heat over that step, toward the temperature where
 * the two balance. Cooling time in dense gas can be far shorter than a step, so the energy is
 * solved for implicitly, the energy the gas ends the step with sets the rate it changed at, the
 * way GADGET does, Katz et al. 1996. https://doi.org/10.1086/192305
 */
export const coolGas = system((world) => {
  world.query(Active, Gas, R(Clock)).each(radiate);
});

function radiate(gas: Cursor<typeof Gas>, { start, end }: ReadonlyCursor<typeof Clock>) {
  gas.energy = cool((end - start) * TICK, gas.energy, gas.density, gas.metals);
}
