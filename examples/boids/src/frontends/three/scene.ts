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
import { cameraZ, fieldOfView, resizeViewport } from '../viewport';
import { createBackground } from './background';
import { createBirdColorAttribute, createBirdGeometry, createBirdMaterial } from './paper-bird';

export function createScene(world: World) {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const scene = new Scene();
  const camera = new PerspectiveCamera(fieldOfView, 1, 0.1, 1000);
  camera.position.z = cameraZ;

  const time = new Uniform(0);
  scene.add(createBackground(time));
  const mesh = new InstancedMesh(createBirdGeometry(), createBirdMaterial(time), BOID_COUNT);
  mesh.instanceColor = createBirdColorAttribute(BOID_COUNT);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  const sunlight = new DirectionalLight(0xffffff, 2.2);
  sunlight.position.set(-2, 3, 3);
  scene.add(mesh, new AmbientLight(0xffffff, 1.4), sunlight);

  function resize() {
    const { width, height, aspect, pixelRatio } = resizeViewport(world);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    renderer.setDrawingBufferSize(width, height, pixelRatio);
  }

  resize();
  window.addEventListener('resize', resize);
  return { renderer, scene, camera, mesh, time };
}
