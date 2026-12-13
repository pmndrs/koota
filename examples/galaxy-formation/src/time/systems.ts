import { R, type World } from 'koota';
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
  world.query(R(Clock)).eachTable(({ end }, { count }) => {
    let least = soonest;
    for (let row = 0; row < count; row++) if (end[row] < least) least = end[row];
    soonest = least;
  });
  const now = soonest === Infinity ? time.now : soonest;
  const delta = (now - time.now) * TICK;
  world.set(Time, { now, delta, elapsed: time.elapsed + delta });
}

/** Starts the next step of each active body, as long as its physics allows. */
export function assignSteps(world: World) {
  const { now } = world.get(Time)!;
  world.query(Clock).eachTable(({ start, end, limit }, { count }) => {
    for (let row = 0; row < count; row++) {
      if (end[row] !== now) continue;
      start[row] = now;
      end[row] = now + ticksFor(now, limit[row]);
      limit[row] = Infinity;
    }
  });
}
