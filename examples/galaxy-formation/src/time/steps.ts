import { R, type World } from 'koota';
import { Clock, Time } from './traits';

// Bodies step on a hierarchy of steps, each half the one above, so a body on a short step always
// meets those on longer steps at their ends, Makino 1991, as in GADGET-2. Dense gas at the center
// of the galaxy takes steps thousands of times shorter than the halo around it, and only the
// bodies whose step ends are updated.

// The longest step in megayears. Gravity and the gas set each body's step, so this only bounds
// bodies far out in the halo, where the pull is weak and the gas thin
export const LONGEST_STEP = 10;
// Ticks in the longest step, so the shortest step is LONGEST_STEP / TICKS
const TICKS = 2 ** 20;
export const TICK = LONGEST_STEP / TICKS;

/**
 * The longest step that is no longer than a duration and that starts at now, which is any step in
 * the hierarchy that now falls on a boundary of.
 */
export function ticksFor(now: number, duration: number) {
  let ticks = TICKS;
  while (ticks > 1 && (ticks * TICK > duration || now % ticks !== 0)) ticks /= 2;
  return ticks;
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
