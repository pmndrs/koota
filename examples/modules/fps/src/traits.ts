import { required, trait } from 'koota';

export const Fps = trait({
  // Frames per second over the last full second, and its range so far.
  rate: 0,
  min: Infinity,
  max: 0,
  // Frames counted since the start time in milliseconds.
  frames: 0,
  start: () => performance.now(),
});

// The canvas the rate is drawn on. Only present in a browser while the panel is mounted.
export const FpsPanel = trait(required<HTMLCanvasElement>());
