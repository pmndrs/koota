import { createActions } from 'koota';
import { Pace } from './traits';

export const timeActions = createActions((world) => ({
  /** Megayears per second. Zero pauses the simulation. */
  setSpeed: (speed: number) => {
    if (!Number.isFinite(speed) || speed < 0)
      throw new RangeError('Speed must be finite and nonnegative');
    world.set(Pace, { speed });
  },
}));
