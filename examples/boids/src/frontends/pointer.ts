import type { World } from 'koota';
import { pointerActions } from '../input/actions';

export function attachPointer(world: World, canvas: HTMLCanvasElement, viewHeight: number) {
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

  canvas.addEventListener('pointerenter', track);
  canvas.addEventListener('pointermove', track);
  canvas.addEventListener('pointerdown', track);
  canvas.addEventListener('pointerleave', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'touch') release(event);
  });
  window.addEventListener('blur', clear);
  window.addEventListener('resize', project);
}
