import { trait } from 'koota';

// The clock reads milliseconds and exposes a frame delta in seconds.
export const Time = trait({ current: 0, delta: 0 });
