import type { World } from 'koota';
import { pointerActions } from '../input/actions';
import { viewHeight } from './viewport';

export function attachPointer(world: World, canvas: HTMLCanvasElement) {
  const actions = pointerActions(world);
  let pointer: PointerEvent | undefined;

  function project() {
    if (!pointer) return;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const unitsPerPixel = viewHeight / height;
    actions.move({
      x: (pointer.clientX - left - width / 2) * unitsPerPixel,
      y: (top + height / 2 - pointer.clientY) * unitsPerPixel,
      radius: 48 * unitsPerPixel,
    });
  }

  function track(event: PointerEvent) {
    if (!event.isPrimary) return;
    pointer = event;
    project();
  }

  function clear() {
    pointer = undefined;
    actions.clear();
  }

  function release(event: PointerEvent) {
    if (event.pointerId === pointer?.pointerId) clear();
  }

  function lift(event: PointerEvent) {
    if (event.pointerType === 'touch') release(event);
  }

  const controller = new AbortController();
  const options = { signal: controller.signal };
  canvas.addEventListener('pointerenter', track, options);
  canvas.addEventListener('pointermove', track, options);
  canvas.addEventListener('pointerdown', track, options);
  canvas.addEventListener('pointerleave', release, options);
  canvas.addEventListener('pointercancel', release, options);
  canvas.addEventListener('pointerup', lift, options);
  window.addEventListener('blur', clear, options);
  window.addEventListener('resize', project, options);
  return () => controller.abort();
}
