import { IncompatibleEdit } from '../replace';
import { $internal } from '../internal';
import type { Trait } from '../trait/types';
import { claimStates, defineMachine } from './machine';
import type { MachineOptions, MachineStates } from './types';

/** A machine added on save must wait for the entire module to accept its states. */
export function prepareMachine(options: MachineOptions<MachineStates>, claimed: Set<Trait>) {
  for (const state of Object.values(options.states)) {
    if (state[$internal].registered)
      return new IncompatibleEdit('A new machine needs a state already registered in the world.');
  }
  const value = defineMachine(options);
  function prepare(changing: Set<Trait>) {
    for (const state of value[$internal].machine!.members) {
      if (claimed.has(state)) throw new Error('Koota: A trait belongs to one machine.');
      if (changing.has(state) || state[$internal].registered)
        throw new IncompatibleEdit(
          'Add a machine before using its states and separately from editing their schemas.'
        );
      claimed.add(state);
    }
    return () => claimStates(value);
  }
  return { value, prepare };
}
