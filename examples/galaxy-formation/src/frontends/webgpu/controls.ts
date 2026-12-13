import type { World } from 'koota';
import { cameraActions } from './actions';
import { OrbitCamera } from './traits';

export function attachCameraControls(world: World, canvas: HTMLCanvasElement) {
  const { turn, zoom, setZoomDirection } = cameraActions(world);
  const drag = { active: false, x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (event) => {
    drag.active = true;
    drag.x = event.clientX;
    drag.y = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointerup', () => {
    drag.active = false;
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag.active) return;
    // A drag across the canvas's height turns the camera once around
    const scale = (2 * Math.PI) / canvas.clientHeight;
    turn((drag.x - event.clientX) * scale, (drag.y - event.clientY) * scale);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoom(event.deltaY * 0.002);
    },
    { passive: false }
  );
  // Captured before the speed slider sees them, so the up and down arrows always zoom
  const arrows: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(event.key in arrows)) return;
      event.preventDefault();
      setZoomDirection(arrows[event.key]);
    },
    true
  );
  window.addEventListener('keyup', (event) => {
    if (arrows[event.key] === world.get(OrbitCamera)!.zooming) setZoomDirection(0);
  });
  window.addEventListener('blur', () => {
    setZoomDirection(0);
  });
}
