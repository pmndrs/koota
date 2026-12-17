import { type Cursor, type Entity, Global, R, type ReadonlyCursor, Self, type World } from 'koota';
import { TICK, ticksFor } from './steps';
import { Active, Clock, Pace, Time } from './traits';

/** The caller supplies a monotonic clock in milliseconds. The first sample starts the clock. */
export function updateTime(world: World, now: number, maxSeconds = Infinity) {
  const { current } = world.get(Pace)!;
  const seconds = current < 0 ? 0 : Math.min((now - current) / 1000, maxSeconds);
  world.set(Pace, { current: now, seconds });
}

// The soonest end of any body's step and the bodies whose step ends then. The walk's callback is
// created once and keeps what it finds in objects, which lets the walk run without a check or an
// allocation at each body
const soonest = { end: Infinity, count: 0 };
const due: Entity[] = [];
const findSoonest = ({ end }: ReadonlyCursor<typeof Clock>, entity: Entity) => {
  if (end > soonest.end) return;
  if (end < soonest.end) {
    soonest.end = end;
    soonest.count = 0;
  }
  due[soonest.count++] = entity;
};

/** Moves time to the soonest end of any body's step and marks the bodies whose step ends then. */
export function advanceTime(world: World) {
  const time = world.get(Time)!;
  soonest.end = Infinity;
  soonest.count = 0;
  world.query(R(Clock), Self).each(findSoonest);
  const now = soonest.end === Infinity ? time.now : soonest.end;
  const delta = (now - time.now) * TICK;
  world.set(Time, { now, delta, elapsed: time.elapsed + delta });
  world.query(Active).remove(Active);
  for (let i = 0; i < soonest.count; i++) due[i].add(Active);
}

/** Starts the next step of each active body, as long as its physics allows. */
export function assignSteps(world: World) {
  world.query(Active, Clock, R(Global(Time))).each(assign);
}

function assign(clock: Cursor<typeof Clock>, { now }: ReadonlyCursor<typeof Time>) {
  clock.start = now;
  clock.end = now + ticksFor(now, clock.limit);
  clock.limit = Infinity;
}
