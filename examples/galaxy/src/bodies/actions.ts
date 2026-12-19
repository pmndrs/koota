import { createActions, type Entity, R } from 'koota';
import { endStep, TICK, ticksFor } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { Acceleration, Velocity } from './traits';

export const bodyActions = createActions((world) => {
  const bodies = world.query(Clock, Velocity, R(Acceleration));

  return {
    /**
     * Ends a body's step sooner, so a body whose motion just changed sharply gets its forces
     * updated in time, Durier & Dalla Vecchia 2012. The first half kick assumed the longer step,
     * so the part of it beyond the new end is taken back. Returns how much shorter the step
     * became in megayears.
     * https://doi.org/10.1111/j.1365-2966.2011.19712.x
     */
    shortenStep: (entity: Entity, duration: number) => {
      const { now } = world.get(Time)!;
      const [clock, velocity, acceleration] = bodies.get(entity);
      clock.limit = Math.min(clock.limit, duration);
      if (clock.end === now) return 0;
      const ticks = ticksFor(now, duration);
      const end = now + ticks;
      if (end >= clock.end) return 0;

      const cut = (clock.end - end) * TICK;
      velocity.x -= (acceleration.x * cut) / 2;
      velocity.y -= (acceleration.y * cut) / 2;
      velocity.z -= (acceleration.z * cut) / 2;
      endStep(entity, clock, now, ticks);
      return cut;
    },
  };
});
