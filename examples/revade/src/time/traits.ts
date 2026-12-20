import { trait } from 'koota';

// Each simulation tick advances by delta seconds.
export const Time = trait({ lastTick: -1, delta: 1 / 60 });
