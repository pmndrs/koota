import { f64, trait } from 'koota';

// Gravity reads positions and writes accelerations in disjoint rows.
const sharedZero = typeof SharedArrayBuffer === 'undefined' ? f64(0) : f64.shared(0);

// Kiloparsecs, kiloparsecs per megayear and solar masses. Every number a system walks is a double
// in a typed column, so a step reads and writes whole tables in place. A body is slowed over many
// thousands of small steps, which single precision would round away
export const Position = trait({ x: sharedZero, y: sharedZero, z: sharedZero });
export const Velocity = trait({ x: f64(0), y: f64(0), z: f64(0) });
export const Mass = trait({ value: f64(0) });
// Set by gravity and added to by the forces of other domains, then applied in the kicks
export const Acceleration = trait({ x: sharedZero, y: sharedZero, z: sharedZero });
