import { Application } from 'pixi.js';
import { Camera } from 'pixi3d/pixi7';
import { getViewport, viewHeight } from '../viewport';
import { createPoints } from './points';

export function createScene() {
  const app = new Application<HTMLCanvasElement>({
    antialias: true,
    powerPreference: 'high-performance',
  });

  // The orthographic size spans from the center of the view to its top.
  Camera.main.orthographic = true;
  Camera.main.orthographicSize = viewHeight / 2;
  Camera.main.position.z = 100;

  const points = createPoints();
  app.stage.addChild(points.mesh);

  function resize() {
    const { width, height, pixelRatio } = getViewport();
    app.renderer.resolution = pixelRatio;
    app.renderer.resize(width, height);
  }

  resize();
  window.addEventListener('resize', resize);
  return { app, points };
}
