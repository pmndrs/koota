import { type Cursor, Global, R, type ReadonlyCursor, type World } from 'koota';
import { TICK, ticksFor } from './steps';
import { Clock, Pace, Time } from './traits';

/** The caller supplies a monotonic clock in milliseconds. The first sample starts the clock. */
export function updateTime(world: World, now: number, maxSeconds = Infinity) {
  const { current } = world.get(Pace)!;
  const seconds = current < 0 ? 0 : Math.min((now - current) / 1000, maxSeconds);
  world.set(Pace, { current: now, seconds });
}

// The soonest end of any body's step. The walk's callback is created once and keeps what it
// finds in an object, which lets the walk run without a check or an allocation at each body
const soonest = { end: Infinity };
const findSoonest = ({ end }: ReadonlyCursor<typeof Clock>) => {
  if (end < soonest.end) soonest.end = end;
};

/** Moves time to the soonest end of any body's step. */
export function advanceTime(world: World) {
  const time = world.get(Time)!;
  soonest.end = Infinity;
  world.query(R(Clock)).each(findSoonest);
  const now = soonest.end === Infinity ? time.now : soonest.end;
  const delta = (now - time.now) * TICK;
  world.set(Time, { now, delta, elapsed: time.elapsed + delta });
}

/** Starts the next step of each active body, as long as its physics allows. */
export function assignSteps(world: World) {
  world.query(Clock, R(Global(Time))).each(assign);
}

function assign(clock: Cursor<typeof Clock>, { now }: ReadonlyCursor<typeof Time>) {
  if (clock.end !== now) return;
  clock.start = now;
  clock.end = now + ticksFor(now, clock.limit);
  clock.limit = Infinity;
}
