import type { World } from 'koota';
import { pointerActions } from './actions';

export function attachPointer(world: World, canvas: HTMLCanvasElement, frustumSize: number) {
  const { spawnAtPointer } = pointerActions(world);
  let isPointerDown = false;
  function press(event: PointerEvent) {
    isPointerDown = true;
    spawnAtPointer(event, frustumSize);
  }
  function drag(event: PointerEvent) {
    if (isPointerDown) spawnAtPointer(event, frustumSize);
  }
  function release() {
    isPointerDown = false;
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  canvas.addEventListener('pointerdown', press, options);
  canvas.addEventListener('pointermove', drag, options);
  canvas.addEventListener('pointerup', release, options);
  canvas.addEventListener('pointerout', release, options);
  canvas.addEventListener('pointercancel', release, options);
  return () => controller.abort();
}
