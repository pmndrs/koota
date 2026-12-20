import { f32, trait } from 'koota';
import { vec3 } from 'math';

export const Position = trait({ value: f32(vec3.create()) });
export const Velocity = trait({ value: f32(vec3.create()) });
export const Acceleration = trait({ value: vec3.create() });
export const FlockBounds = trait({ radius: 200 });
