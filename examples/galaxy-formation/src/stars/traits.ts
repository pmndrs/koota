import { trait } from 'koota';

// A star particle stands for a cluster of stars born together. Age is in megayears, birth mass
// is the mass it formed with in solar masses, and metals the metal mass fraction it was born with
export const Star = trait({ age: 0, birthMass: 0, metals: 0 });
export type StarRecord = { age: number; birthMass: number; metals: number };

// The star clusters whose massive stars blew up this step, where they were
export type Supernova = { x: number; y: number; z: number };
export const Supernovae = trait(() => [] as Supernova[]);
