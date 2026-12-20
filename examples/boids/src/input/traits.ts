import { trait } from 'koota';

// Birds turn away from anything within the radius. Coordinates are on the flock's XY plane.
export const Pointer = trait({ x: 0, y: 0, radius: 12 });
