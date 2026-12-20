export const viewHeight = 500;
// Keep the nozzles and recycling floor below the visible area.
export const floor = -viewHeight / 2 - 80;

export function getViewport() {
  const { innerWidth: width, innerHeight: height } = window;
  // Cap the drawing buffer at 1080p in either orientation.
  const pixelRatio = Math.min(1, 1920 / Math.max(width, height), 1080 / Math.min(width, height));
  return { width, height, pixelRatio };
}
