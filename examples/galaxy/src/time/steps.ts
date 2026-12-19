import type { Cursor, Entity } from 'koota';
import { type Clock, Rung } from './traits';

// Bodies step on a hierarchy of steps, each half the one above, so a body on a short step always
// meets those on longer steps at their ends, Makino 1991, as in GADGET-2. Dense gas at the center
// of the galaxy takes steps thousands of times shorter than the halo around it, and only the
// bodies whose step ends are updated.
// Hierarchical steps, Makino (1991). https://doi.org/10.1093/pasj/43.6.859
// GADGET-2, Springel (2005). https://arxiv.org/abs/astro-ph/0505010

// The longest step in megayears. Gravity and the gas set each body's step, so this only bounds
// bodies far out in the halo, where the pull is weak and the gas thin
export const LONGEST_STEP = 10;
// The rung of the longest step. Rungs count up from the shortest step, each twice the one below
export const TOP_RUNG = 20;
// Ticks in the longest step, so the shortest step is LONGEST_STEP / TICKS
const TICKS = 2 ** TOP_RUNG;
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

/**
 * Write the clock before changing the rung. A hook on the rung can move the body to another row.
 */
export function endStep(body: Entity, clock: Cursor<typeof Clock>, now: number, ticks: number) {
  clock.end = now + ticks;
  const rung = Math.log2(ticks);
  if (body.targetFor(Rung) !== rung) body.add(Rung(rung));
}
