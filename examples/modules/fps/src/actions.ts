import { createActions } from 'koota';
import { createPanel } from './panel';
import { Fps, FpsPanel } from './traits';

export const fpsActions = createActions((world) => ({
  mount: (parent: HTMLElement) => {
    if (world.has(FpsPanel)) return;
    const canvas = createPanel();
    parent.append(canvas);
    world.add(Fps, FpsPanel(canvas));
  },
  unmount: () => {
    world.get(FpsPanel)?.remove();
    world.remove(FpsPanel);
  },
}));
