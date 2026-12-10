import { relation, trait } from 'koota';
import type { GridBoid } from './grid';

export const NeighborOf = relation();
export const NeighborGrid = trait(() => ({
  boids: [] as GridBoid[],
  cells: [] as GridBoid[][],
  radius: 0,
}));
