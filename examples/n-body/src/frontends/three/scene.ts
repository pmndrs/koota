import { Color, OrthographicCamera, Scene, WebGLRenderer } from 'three';

export function createScene(frustumSize: number) {
  const renderer = new WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  const scene = new Scene();
  scene.background = new Color(0x000000);

  const camera = new OrthographicCamera(0, 0, frustumSize / 2, -frustumSize / 2, 0.1, 500);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);

  function resize() {
    const aspect = window.innerWidth / window.innerHeight;
    camera.left = (-frustumSize * aspect) / 2;
    camera.right = (frustumSize * aspect) / 2;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  resize();
  window.addEventListener('resize', resize);
  return { renderer, camera, scene };
}
