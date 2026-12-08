import { trait } from 'koota';

export const Ball = trait({ radius: 10, color: () => ({ r: 0, g: 0, b: 0 }) });
export const Position = trait({ x: 0, y: 0 });
export const Velocity = trait({ x: 0, y: 0 });
export const Bounds = trait({ width: 1280, height: 720 });
export const IsIdle = trait();
export const WobblesOnHover = trait({ strength: 0.5 });
// startsAt is a performance.now() timestamp in milliseconds. The cooldown is in seconds.
export const WobblesOnIdle = trait({ startsAt: 0, cooldown: 4, strength: 0.25 });
export const WobbleCooldown = trait({ remaining: 0 });
