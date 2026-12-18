import { f32, f64, trait } from 'koota';

export const Position = trait({ xy: f32([0, 0]) });
export const Velocity = trait({ xy: f32([0, 0]) });
export const Mass = trait({ value: f64(0) });
export const Circle = trait({ radius: f32(0) });
export const Acceleration = trait({ x: f64(0), y: f64(0) });

export const IsCentralMass = trait();
export const IsOrbiter = trait();
