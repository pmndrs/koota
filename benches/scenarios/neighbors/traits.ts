import { i32, trait, type Entity } from 'koota';

export const Position = trait({ x: 0, y: 0, z: 0 });
export const Velocity = trait({ x: 0, y: 0, z: 0 });
export const Acceleration = trait({ x: 0, y: 0, z: 0 });
export const Gas = trait({ density: 0, heat: 0 });

// The spatial index has one row per bucket and one per particle.
export const Buckets = trait([{ start: i32(0), next: i32(0) }]);
export const ParticleOrder = trait([{ bucket: i32(0), walked: 0 as Entity, order: 0 as Entity }]);
