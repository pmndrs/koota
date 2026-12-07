import { trait } from 'koota';

export const Position = trait({ x: 0, y: 0 });
export const Velocity = trait({ x: 0, y: 0 });
export const Mass = trait({ value: 0 });
export const Circle = trait({ radius: 0 });
export const Acceleration = trait({ x: 0, y: 0 });
export const IsCentralMass = trait();

export const bodyTraits = [Position, Velocity, Mass, Circle, Acceleration] as const;
