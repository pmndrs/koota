import { Global, R, type World } from 'koota';
import { TICK, ticksFor } from './steps';
import { Clock, Pace, Time } from './traits';

/** The caller supplies a monotonic clock in milliseconds. The first sample starts the clock. */
export function updateTime(world: World, now: number, maxSeconds = Infinity) {
  const { current } = world.get(Pace)!;
  const seconds = current < 0 ? 0 : Math.min((now - current) / 1000, maxSeconds);
  world.set(Pace, { current: now, seconds });
}

/** Moves time to the soonest end of any body's step. */
export function advanceTime(world: World) {
  const time = world.get(Time)!;
  let soonest = Infinity;
  for (const [{ end }, { count }] of world.query(R(Clock)).tables()) {
    for (let i = 0; i < count; i++) if (end[i] < soonest) soonest = end[i];
  }
  const now = soonest === Infinity ? time.now : soonest;
  const delta = (now - time.now) * TICK;
  world.set(Time, { now, delta, elapsed: time.elapsed + delta });
}

/** Starts the next step of each active body, as long as its physics allows. */
export function assignSteps(world: World) {
  const clocks = world.query(Clock, R(Global(Time)));
  for (const [{ start, end, limit }, { now }, { count }] of clocks.tables()) {
    for (let i = 0; i < count; i++) {
      if (end[i] !== now) continue;
      start[i] = now;
      end[i] = now + ticksFor(now, limit[i]);
      limit[i] = Infinity;
    }
  }
}
