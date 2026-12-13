import { createActions, type Entity } from 'koota';
import { bodyActions } from '../bodies/actions';
import { ADIABATIC_INDEX } from '../units';
import { COURANT } from './config';
import { Gas } from './traits';

export const gasActions = createActions((world) => ({
  /** Add energy per unit mass and shorten the step for the new sound speed. */
  heat: (entity: Entity, rise: number) => {
    const gas = entity.get(Gas)!;
    const energy = gas.energy + rise;
    const sound = Math.sqrt(ADIABATIC_INDEX * (ADIABATIC_INDEX - 1) * energy);
    const cut = bodyActions(world).shortenStep(entity, (COURANT * gas.smoothing) / sound);
    // Undo the part of the first half step of heating beyond the new end.
    entity.set(Gas, { energy: Math.max(energy - (gas.energyRate * cut) / 2, 0) });
  },
}));
