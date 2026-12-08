import { relation, trait } from 'koota';
import { vec3 } from 'math';

export const Position = trait({ value: vec3.create() });
export const Velocity = trait({ value: vec3.create() });
export const Acceleration = trait({ value: vec3.create() });
export const NeighborOf = relation();
export const FlockBounds = trait({ radius: 200 });
