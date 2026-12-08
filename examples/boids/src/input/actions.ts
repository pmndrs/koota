import { createActions } from 'koota';
import { Pointer } from './traits';

export const pointerActions = createActions((world) => ({
  move(
    { clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>,
    bounds: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
    viewHeight: number
  ) {
    const unitsPerPixel = viewHeight / bounds.height;
    world.upsert(Pointer, {
      x: (clientX - bounds.left - bounds.width / 2) * unitsPerPixel,
      y: (bounds.top + bounds.height / 2 - clientY) * unitsPerPixel,
      unitsPerPixel,
    });
  },
  clear() {
    world.remove(Pointer);
  },
}));
