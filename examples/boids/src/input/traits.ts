import { trait } from 'koota';

// Present while the primary pointer is active. Coordinates are on the flock's XY plane.
export const Pointer = trait({ x: 0, y: 0, unitsPerPixel: 1 });
