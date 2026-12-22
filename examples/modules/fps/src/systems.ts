import { Global, R, system } from 'koota';
import { drawPanel } from './panel';
import { Fps, FpsPanel } from './traits';

// Counts one frame per call and takes a reading every second.
export const updateFps = system((world) => {
  world.query(Global(Fps)).each((fps) => {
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
  });
});

// Draws each new reading. Run it after updateFps.
export const drawFps = system((world) => {
  world.query(R(Global(FpsPanel, Fps))).each((canvas, fps) => {
    // The count is only zero right after a reading.
    if (fps.frames === 0) drawPanel(canvas, fps);
  });
});
