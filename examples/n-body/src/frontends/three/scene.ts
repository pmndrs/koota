import { Color, OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { getMaxPixelRatio, viewHeight } from '../viewport';

export function createScene() {
  const renderer = new WebGLRenderer({
    antialias: true,
    depth: false,
    powerPreference: 'high-performance',
  });
  const scene = new Scene();
  scene.background = new Color(0x000000);

  const camera = new OrthographicCamera(0, 0, viewHeight / 2, -viewHeight / 2, 0.1, 500);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);

  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    const aspect = width / height;
    camera.left = (-viewHeight * aspect) / 2;
    camera.right = (viewHeight * aspect) / 2;
    camera.updateProjectionMatrix();
    renderer.setDrawingBufferSize(width, height, Math.min(1, getMaxPixelRatio(width, height)));
  }

  resize();
  window.addEventListener('resize', resize);
  return { renderer, camera, scene };
}
