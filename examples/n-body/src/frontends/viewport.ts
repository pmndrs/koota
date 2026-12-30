/** How much of the world fits between the top and the bottom of the screen. */
export const viewHeight = 8000;

/**
 * The largest pixel ratio that keeps the drawing buffer within 1080p, whatever the screen size
 * and orientation. Frontends cap their device pixel ratio with it so large and dense screens
 * render no more pixels than a 1080p one.
 */
export function getMaxPixelRatio(width: number, height: number) {
  return Math.min(1920 / Math.max(width, height), 1080 / Math.min(width, height));
}
