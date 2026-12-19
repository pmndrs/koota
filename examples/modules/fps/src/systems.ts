import { system } from 'koota';
import { drawPanel } from './panel';
import { Fps, FpsPanel } from './traits';

// Counts one frame per call and takes a reading every second.
export const updateFps = system((world) => {
  const fps = world.get(Fps);
  if (!fps) return;

  fps.frames++;
  const now = performance.now();
  const elapsed = now - fps.start;
  if (elapsed >= 1000) {
    fps.rate = (fps.frames * 1000) / elapsed;
    fps.min = Math.min(fps.min, fps.rate);
    fps.max = Math.max(fps.max, fps.rate);
    fps.frames = 0;
    fps.start = now;
  }
  world.set(Fps, fps);
});

// Draws each new reading. Run it after updateFps.
export const drawFps = system((world) => {
  const canvas = world.get(FpsPanel);
  const fps = world.get(Fps);
  // The count is only zero right after a reading.
  if (canvas && fps?.frames === 0) drawPanel(canvas, fps);
});
