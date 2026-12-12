import { trait } from 'koota';
import { vec2, vec3 } from 'math';
import { PARTICLE_COUNT } from './config';

export const Position = trait({ value: vec3.create() });
export const Velocity = trait({ value: vec2.create() });
export const Size = trait({ value: 1 });
export const Color = trait({ rgb: vec3.create() });
export const Flutter = trait({ phase: 0, sway: 0, drag: 0 });
export const Shimmer = trait({ phase: 0, speed: 0, base: 1, rgb: vec3.create() });
export const IsExpired = trait();

export const ParticleCycle = trait({
  floor: -1000,
  limit: PARTICLE_COUNT,
  drain: false,
  refilling: false,
});
