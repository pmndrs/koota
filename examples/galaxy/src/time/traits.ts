import { f64, identifier, trait } from 'koota';

// Simulated time. Now counts ticks, each a fixed fraction of the longest step. Delta is how long
// the last step lasted and elapsed the total, both in megayears
export const Time = trait({ now: 0, delta: 0, elapsed: 0 });

// Each body moves on its own step, from start to end in ticks. A body is active when time reaches
// the end of its step, and only active bodies have their forces updated. Limit is the longest next
// step in megayears that the body's physics allows, lowered by any domain that needs it shorter
export const Clock = trait({ start: f64(0), end: f64(0), limit: f64(Infinity) });

// The rung of the step hierarchy a body's step ends on. Rung n ends every 2^n ticks, so the bodies
// on a rung end together and time finds the due bodies by rung. A body with a clock and no rung
// has not started a step
export const Rung = identifier<number>({ exclusive: false });

// Held by the bodies whose step ends at the current time. Advancing time gives it to them and
// takes it from the rest, so the systems of a step walk only the bodies they update. It is stored
// apart from the tables, so a body keeps its row as it wakes and sleeps
export const Active = trait().setStorage('sparse');

// Current is the caller's timestamp in milliseconds. Speed and rate are the requested and
// achieved megayears per second. A negative balance means the last step ran ahead of the clock.
export const Pace = trait({ current: -1, seconds: 0, speed: 1, owed: 0, rate: 0 });
