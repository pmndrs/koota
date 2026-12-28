import { createActions } from 'koota';
import { createPanel } from './panel';
import { Fps, FpsPanel } from './traits';

export const fpsActions = createActions((world) => ({
  mount: (parent: HTMLElement) => {
    if (world.has(FpsPanel)) return;
    const canvas = createPanel();
    parent.append(canvas);
    world.add(Fps, FpsPanel(canvas));
    // The canvas lives as long as its trait, however the trait is removed.
    const unsubscribe = world.onRemove(FpsPanel, () => {
      canvas.remove();
      unsubscribe();
    });
  },
  unmount: () => world.remove(Fps, FpsPanel),
}));
