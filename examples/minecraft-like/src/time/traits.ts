import { trait } from 'koota';

// Delta is in seconds. Current is in milliseconds and negative until the first update.
export const Time = trait({ delta: 0, current: -1 });
