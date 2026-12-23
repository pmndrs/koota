import {
  type Cursor,
  type Entity,
  Global,
  Not,
  R,
  type ReadonlyCursor,
  Self,
  type World,
  system,
} from 'koota';
import { endStep, TICK, ticksFor, TOP_RUNG } from './steps';
import { Active, Clock, Pace, Rung, Time } from './traits';

/** The caller supplies a monotonic clock in milliseconds. The first sample starts the clock. */
export const updateTime = system((world, now: number, maxSeconds: number = Infinity) => {
  const { current } = world.get(Pace)!;
  const seconds = current < 0 ? 0 : Math.min((now - current) / 1000, maxSeconds);
  world.set(Pace, { current: now, seconds });
});

/**
 * Moves time to the soonest end of any body's step and marks the bodies whose step ends then. The
 * lowest rung that holds a body ends first, and with it every rung whose period divides that time.
 * A body that has not started a step is due at once.
 */
export const advanceTime = system((world) => {
  const time = world.get(Time)!;
  let now = time.now;
  world.query(Active).remove(Active);
  const unstarted = world.query(Clock, Not(Rung));
  if (unstarted.length > 0) {
    unstarted.each((clock) => {
      clock.start = clock.end = now;
    });
    unstarted.add(Active);
  } else {
    let rung = 0;
    while (rung <= TOP_RUNG && world.lookup(Rung(rung)) === undefined) rung++;
    if (rung <= TOP_RUNG) {
      now = (Math.floor(now / 2 ** rung) + 1) * 2 ** rung;
      for (; rung <= TOP_RUNG && now % 2 ** rung === 0; rung++) {
        world.query(Rung(rung)).add(Active);
      }
    }
  }
  const delta = (now - time.now) * TICK;
  world.set(Time, { now, delta, elapsed: time.elapsed + delta });
});

/** Starts the next step of each active body, as long as its physics allows. */
export const assignSteps = system((world) => {
  world.query(Active, Clock, R(Global(Time)), Self).each(assign);
});

function assign(clock: Cursor<typeof Clock>, { now }: ReadonlyCursor<typeof Time>, body: Entity) {
  const ticks = ticksFor(now, clock.limit);
  clock.start = now;
  clock.limit = Infinity;
  endStep(body, clock, now, ticks);
}
