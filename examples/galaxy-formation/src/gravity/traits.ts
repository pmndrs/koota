import { trait } from 'koota';
import { createGravityTree } from './tree';

export const GravityTree = trait(createGravityTree);

// Mean residual acceleration from the last step in which every body was active.
export const Drift = trait({ x: 0, y: 0, z: 0 });
