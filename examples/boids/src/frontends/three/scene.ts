import type { World } from 'koota';
import {
  AmbientLight,
  DirectionalLight,
  DynamicDrawUsage,
  InstancedMesh,
  PerspectiveCamera,
  Scene,
  Uniform,
  WebGLRenderer,
} from 'three';
import { BOID_COUNT } from '../../boids/config';
import { FlockBounds } from '../../boids/traits';
import { createBackground } from './background';
import { createBirdColors, createBirdGeometry, createBirdMaterial } from './paper-bird';

export function createScene(world: World) {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const scene = new Scene();
  const camera = new PerspectiveCamera(75, 1, 0.1, 1000);
  camera.position.z = 100;
  const viewHeight = 2 * camera.position.z * Math.tan((camera.fov * Math.PI) / 360);

  const time = new Uniform(0);
  scene.add(createBackground(time));
  const mesh = new InstancedMesh(createBirdGeometry(), createBirdMaterial(time), BOID_COUNT);
  mesh.instanceColor = createBirdColors(BOID_COUNT);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  const sunlight = new DirectionalLight(0xffffff, 2.2);
  sunlight.position.set(-2, 3, 3);
  scene.add(mesh, new AmbientLight(0xffffff, 1.4), sunlight);

  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const pixelRatio = Math.min(1, 1920 / Math.max(width, height), 1080 / Math.min(width, height));
    renderer.setDrawingBufferSize(width, height, pixelRatio);

    world.set(FlockBounds, { radius: (viewHeight / 2) * Math.min(1, camera.aspect) * 0.9 });
  }

  resize();
  window.addEventListener('resize', resize);
  return { renderer, scene, camera, mesh, time, viewHeight };
}
