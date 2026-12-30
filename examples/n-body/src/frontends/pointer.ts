import type { World } from 'koota';
import { repulsorActions } from '../repulsors/actions';
import { viewHeight } from './viewport';

export function attachPointer(world: World, canvas: HTMLCanvasElement) {
  const repulsors = repulsorActions(world);
  let isPointerDown = false;
  let lastSpawnTime = 0;

  function spawnAtPointer({ clientX, clientY, timeStamp }: PointerEvent) {
    if (timeStamp - lastSpawnTime < 100) return;
    lastSpawnTime = timeStamp;

    const { innerWidth: width, innerHeight: height } = window;
    const x = (clientX / width - 0.5) * viewHeight * (width / height);
    const y = (0.5 - clientY / height) * viewHeight;
    repulsors.spawn({ x, y });
  }
  function press(event: PointerEvent) {
    isPointerDown = true;
    spawnAtPointer(event);
  }
  function drag(event: PointerEvent) {
    if (isPointerDown) spawnAtPointer(event);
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
