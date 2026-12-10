import { trait } from 'koota';

export const IsDying = trait();
export const IsShieldVisible = trait();
// Effect ages and durations are in seconds.
export const Shield = trait({ duration: 1.4, age: 0 });
export const Explosion = trait({ duration: 0.5, age: 0, count: 12 });
