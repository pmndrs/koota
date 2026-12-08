import { trait } from 'koota';

// Simulated time. Now counts ticks, each a fixed fraction of the longest step. Delta is how long
// the last step lasted and elapsed the total, both in megayears
export const Time = trait({ now: 0, delta: 0, elapsed: 0 });

// Each body moves on its own step, from start to end in ticks. A body is active when time reaches
// the end of its step, and only active bodies have their forces updated. Limit is the longest next
// step in megayears that the body's physics allows, lowered by any domain that needs it shorter
export const Clock = trait({ start: 0, end: 0, limit: Infinity });

export type ClockRecord = { start: number; end: number; limit: number };
export type ClockColumns = { start: number[]; end: number[]; limit: number[] };
