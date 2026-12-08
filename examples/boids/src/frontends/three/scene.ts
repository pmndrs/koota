import type { World } from 'koota';
import {
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from 'three';
import { BOID_COUNT } from '../../boids/config';
import { FlockBounds } from '../../boids/traits';

export function createScene(world: World) {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const scene = new Scene();
  const camera = new PerspectiveCamera(75, 1, 0.1, 1000);
  camera.position.z = 100;

  const mesh = new InstancedMesh(
    new SphereGeometry(1, 12, 12),
    new MeshBasicMaterial({ color: new Color().setRGB(0.5, 0.5, 0.5) }),
    BOID_COUNT
  );
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);

  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const pixelRatio = Math.min(1, 1920 / Math.max(width, height), 1080 / Math.min(width, height));
    renderer.setDrawingBufferSize(width, height, pixelRatio);

    const halfHeight = camera.position.z * Math.tan((camera.fov * Math.PI) / 360);
    world.set(FlockBounds, { radius: halfHeight * Math.min(1, camera.aspect) * 0.9 });
  }

  resize();
  window.addEventListener('resize', resize);
  return { renderer, scene, camera, mesh };
}
