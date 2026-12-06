import { trait } from 'koota';

// Matter that collides and radiates. Density counts nearby gas weighted by closeness. Heat is the
// spread of nearby gas velocities, the random motion cooling takes away
export const Gas = trait({ density: 0, heat: 0 });
