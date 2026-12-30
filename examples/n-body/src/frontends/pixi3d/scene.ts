import { Application } from 'pixi.js';
import { Camera, Mesh3D, StandardMaterial } from 'pixi3d/pixi7';
import { getMaxPixelRatio, viewHeight } from '../viewport';

export function createScene() {
  const app = new Application<HTMLCanvasElement>({
    antialias: true,
    powerPreference: 'high-performance',
  });

  // The orthographic size spans from the center of the view to its top.
  Camera.main.orthographic = true;
  Camera.main.orthographicSize = viewHeight / 2;

  const material = new StandardMaterial();
  material.unlit = true;
  // Bodies share a plane, so the last one drawn goes on top.
  material.state.depthTest = false;
  const circle = Mesh3D.createCircle(material, { radius: 1, segments: 12 });
  app.stage.addChild(circle);

  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    app.renderer.resolution = Math.min(1, getMaxPixelRatio(width, height));
    app.renderer.resize(width, height);
  }

  resize();
  window.addEventListener('resize', resize);
  return { app, circle };
}
