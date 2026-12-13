import { createActions, type Entity } from 'koota';
import { TICK, ticksFor } from '../time/steps';
import { Clock, Time } from '../time/traits';
import { Acceleration, Velocity } from './traits';

export const bodyActions = createActions((world) => ({
  /**
   * Ends a body's step sooner, so a body whose motion just changed sharply gets its forces updated
   * in time, Durier & Dalla Vecchia 2012. The first half kick assumed the longer step, so the part
   * of it beyond the new end is taken back. Returns how much shorter the step became in megayears.
   */
  shortenStep: (entity: Entity, duration: number) => {
    const { now } = world.get(Time)!;
    const clock = entity.get(Clock)!;
    clock.limit = Math.min(clock.limit, duration);
    let cut = 0;
    if (clock.end !== now) {
      const end = now + ticksFor(now, duration);
      if (end < clock.end) {
        cut = (clock.end - end) * TICK;
        const velocity = entity.get(Velocity)!;
        const acceleration = entity.get(Acceleration)!;
        velocity.x -= (acceleration.x * cut) / 2;
        velocity.y -= (acceleration.y * cut) / 2;
        velocity.z -= (acceleration.z * cut) / 2;
        entity.set(Velocity, velocity);
        clock.end = end;
      }
    }
    entity.set(Clock, clock);
    return cut;
  },
}));
