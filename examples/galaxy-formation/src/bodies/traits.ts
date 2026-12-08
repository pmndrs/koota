import { trait } from 'koota';

export const Position = trait({ x: 0, y: 0, z: 0 });
export const Velocity = trait({ x: 0, y: 0, z: 0 });
export const Mass = trait({ value: 0 });
// Set by gravity and added to by the forces of other domains, then applied in the kicks
export const Acceleration = trait({ x: 0, y: 0, z: 0 });

// The columns eachRow hands over for vector and mass traits
export type VectorColumns = { x: number[]; y: number[]; z: number[] };
export type MassColumns = { value: number[] };
