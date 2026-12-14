import type { ReadonlyColumns, Table } from 'koota';
import type { Clock } from './traits';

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

/** A step is full when every clock in the query is due. */
export function allActive(
  clocks: { eachTable(visit: (clock: ReadonlyColumns<typeof Clock>, table: Table) => void): void },
  now: number
) {
  let all = true;
  clocks.eachTable(({ end }, { count }) => {
    if (!all) return;
    for (let i = 0; i < count; i++) {
      if (end[i] !== now) {
        all = false;
        return;
      }
    }
  });
  return all;
}
