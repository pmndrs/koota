import { trait } from 'koota';

// Mean residual acceleration from the last step in which every body was active.
export const Drift = trait({ x: 0, y: 0, z: 0 });
