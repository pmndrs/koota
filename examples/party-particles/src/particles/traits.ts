import { f32, trait, u8 } from 'koota';
import { vec2, vec3 } from 'math';
import { PARTICLE_COUNT } from './config';

// Position, size and color are stored in the layout a renderer reads, so a frontend can upload
// their columns as they are.
export const Position = trait({ value: f32([0, 0, 0]) });
export const Velocity = trait({ value: vec2.create() });
export const Size = trait({ value: f32(1) });
export const Color = trait({ rgba: u8([0, 0, 0, 255]) });
export const Flutter = trait({ phase: 0, sway: 0, drag: 0 });
export const Shimmer = trait({ phase: 0, speed: 0, base: 1, rgb: vec3.create() });
export const IsExpired = trait();

export const ParticleCycle = trait({
  floor: -1000,
  limit: PARTICLE_COUNT,
  drain: false,
  refilling: false,
});
