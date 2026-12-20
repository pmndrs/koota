import { system } from 'koota';
import { Look } from './traits';

// Run after every system that reads the camera motion.
export const resetLook = system((world) => {
  world.set(Look, { yaw: 0, pitch: 0, zoom: 0 });
});
