import type { World } from 'koota';
import { FlockBounds } from '../boids/traits';

export const cameraZ = 100;
export const fieldOfView = 75;
// Height in world units at the XY plane where the flock and pointer are projected.
export const viewHeight = 2 * cameraZ * Math.tan((fieldOfView * Math.PI) / 360);

export function resizeViewport(world: World) {
  const { innerWidth: width, innerHeight: height } = window;
  const aspect = width / height;
  const pixelRatio = Math.min(1, 1920 / Math.max(width, height), 1080 / Math.min(width, height));
  world.set(FlockBounds, { radius: (viewHeight / 2) * Math.min(1, aspect) * 0.9 });
  return { width, height, aspect, pixelRatio };
}
