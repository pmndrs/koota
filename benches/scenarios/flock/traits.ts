import { relation, trait, type Entity } from 'koota';

export const Position = trait({ x: 0, y: 0 });
export const Velocity = trait({ x: 0, y: 0 });
export const Acceleration = trait({ x: 0, y: 0 });

/** The neighbors of a boid as links of a graph. */
export const NeighborOf = relation();
/** The neighbors of a boid as a plain list, which sits in the table beside the other traits. */
export const Neighbors = trait(() => [] as Entity[]);
