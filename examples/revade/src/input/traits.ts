import { trait } from 'koota';

// Movement is a direction in the XY plane with a maximum length of one.
export const Controls = trait({ x: 0, y: 0, firing: false });
