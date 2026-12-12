import { f32, trait } from 'koota';

export const Position = trait({ xy: f32([0, 0]) });
export const Velocity = trait({ xy: f32([0, 0]) });
export const Mass = trait({ value: 0 });
export const Circle = trait({ radius: f32(0) });
export const Acceleration = trait({ x: 0, y: 0 });

// Keep the center and orbiters in one table for gravity and uploads.
export const IsCentralMass = trait().setStorage('sparse');
export const IsOrbiter = trait().setStorage('sparse');
