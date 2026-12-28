import { f32, record, relation, trait, type Entity } from 'koota';

export const NeighborOf = relation();

// Every cell refers to rows of the same position snapshot. Only the birds have identities.
const GridBoids = trait([{ entity: 0 as Entity, x: f32(0), y: f32(0), z: f32(0), cell: 0 }]);
export const NeighborGrid = trait(() => ({
  boids: record(GridBoids),
  cells: [] as number[][],
  radius: 0,
}));
