import { Color, OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { getViewport, viewHeight } from '../../viewport';
import { createPoints } from './points';

export function createScene() {
  const renderer = new WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  const scene = new Scene();
  scene.background = new Color(0x000000);
  const points = createPoints();
  scene.add(points);

  const camera = new OrthographicCamera(0, 0, viewHeight / 2, -viewHeight / 2, 0.1, 500);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);

  function resize() {
    const { width, height, pixelRatio } = getViewport();
    const aspect = width / height;
    camera.left = (-viewHeight * aspect) / 2;
    camera.right = (viewHeight * aspect) / 2;
    camera.updateProjectionMatrix();

    renderer.setDrawingBufferSize(width, height, pixelRatio);
  }

  resize();
  window.addEventListener('resize', resize);
  return { renderer, camera, scene, points };
}
