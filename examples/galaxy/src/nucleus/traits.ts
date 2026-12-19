import { trait } from 'koota';

// The 300 pc search radius is a model choice based on the Milky Way's nuclear stellar disk.
// Sormani et al. (2020) https://doi.org/10.1093/mnras/staa2785
export const NUCLEAR_RADIUS = 0.3;

// Stars keep their own mass, motion and place in the gravity tree.
export const NuclearMember = trait({ host: 0 }).setStorage('sparse');
