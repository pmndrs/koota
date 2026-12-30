import type { World } from 'koota';
import { Application, UniformGroup } from 'pixi.js';
import { Camera } from 'pixi3d/pixi7';
import { cameraZ, fieldOfView, resizeViewport } from '../viewport';
import { createBackground } from './background';
import { createBirds } from './paper-bird';

export function createScene(world: World) {
  const app = new Application<HTMLCanvasElement>({
    antialias: true,
    powerPreference: 'high-performance',
  });
  Camera.main.fieldOfView = fieldOfView;
  Camera.main.position.z = cameraZ;

  const clock = new UniformGroup({ u_Time: 0 });
  const birds = createBirds(clock);
  // The stage draws in order, so the 2D background goes under the 3D birds.
  app.stage.addChild(createBackground(clock), birds.mesh);

  function resize() {
    const { width, height, pixelRatio } = resizeViewport(world);
    app.renderer.resolution = pixelRatio;
    app.renderer.resize(width, height);
  }

  resize();
  window.addEventListener('resize', resize);
  return { app, birds, clock };
}
