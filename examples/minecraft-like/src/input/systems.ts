import type { World } from 'koota';
import { Look } from './traits';

// Run after every system that reads the camera motion.
export function resetLook(world: World) {
  world.set(Look, { yaw: 0, pitch: 0, zoom: 0 });
}
