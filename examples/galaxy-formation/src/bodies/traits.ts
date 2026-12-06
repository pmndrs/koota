import { trait } from 'koota';

export const Position = trait({ x: 0, y: 0, z: 0 });
export const Velocity = trait({ x: 0, y: 0, z: 0 });
export const Mass = trait({ value: 0 });

// The columns eachRow hands over for Position and Velocity
export type VectorColumns = { x: number[]; y: number[]; z: number[] };
export type MassColumns = { value: number[] };
