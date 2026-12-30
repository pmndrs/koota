import { trait } from 'koota';

// Delay is in seconds. Decay is the share of the force and the radius lost per second after it.
export const Repulsor = trait({ force: 0, decay: 0, delay: 0 });
