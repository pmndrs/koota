import { type Entity, trait } from 'koota';

// A star particle stands for a cluster of stars born together
export const Star = trait({ age: 0 });

// The star particles whose massive stars blew up this step
export type Supernova = { entity: Entity; x: number; y: number; z: number };
export const Supernovae = trait(() => [] as Supernova[]);
