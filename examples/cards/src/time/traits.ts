import { trait } from 'koota';

// Delta is in seconds. Current is in milliseconds and negative until the first update.
export const Time = trait({ current: -1, delta: 0 });
