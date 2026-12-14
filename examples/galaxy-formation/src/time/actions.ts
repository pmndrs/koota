import { createActions, Global, type QueryView, R } from 'koota';
import { Clock, Pace, Time } from './traits';

export const timeActions = createActions((world) => ({
  /** Megayears per second. Zero pauses the simulation. */
  setSpeed: (speed: number) => {
    if (!Number.isFinite(speed) || speed < 0)
      throw new RangeError('Speed must be finite and nonnegative');
    world.set(Pace, { speed });
  },

  /** True when every clock in the query, or the whole world, is due this tick. */
  allActive: (clocks: Pick<QueryView, 'select'> = world.query(Clock)) => {
    let all = true;
    clocks.select(R(Clock, Global(Time))).eachTable(({ end }, { now }, { count }) => {
      if (!all) return;
      for (let i = 0; i < count; i++) {
        if (end[i] !== now) {
          all = false;
          return;
        }
      }
    });
    return all;
  },
}));
