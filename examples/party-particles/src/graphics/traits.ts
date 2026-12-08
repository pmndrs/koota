import { trait } from 'koota';

// Each live particle occupies four floats (x, y, z, size) and four color bytes (RGBA).
export const ParticleBuffer = trait(() => ({
  positionSize: new Float32Array(0),
  color: new Uint8Array(0),
  count: 0,
}));
