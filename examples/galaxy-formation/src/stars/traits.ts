import { f64, trait } from 'koota';

// A star particle stands for a cluster of stars born together. Age is in megayears, birth mass
// is the mass it formed with in solar masses, and metals the metal mass fraction it was born with
export const Star = trait({ age: f64(0), birthMass: f64(0), metals: f64(0) });

// The star clusters whose massive stars blew up this step, where they were
export type Supernova = { x: number; y: number; z: number };
export const Supernovae = trait(() => [] as Supernova[]);
