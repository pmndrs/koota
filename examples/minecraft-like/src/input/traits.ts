import { trait } from 'koota';

// Movement is a direction with a maximum length of one.
export const Controls = trait({ x: 0, y: 0, jump: false });
// Camera motion since the last tick. Turns are in radians and a positive zoom moves away.
export const Look = trait({ yaw: 0, pitch: 0, zoom: 0 });
