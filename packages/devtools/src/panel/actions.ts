import { createActions } from '@koota/core';
import { getPanel } from './panel';
import { IsMinimized, IsOpen, Scale } from './traits';

export const panelActions = createActions((world) => ({
  setScale: (value: number) => world.set(getPanel(world), Scale, { value }),
  open: () => world.add(getPanel(world), IsOpen),
  toggle: () => {
    const panel = getPanel(world);
    world.add(panel, world.has(panel, IsOpen) ? IsMinimized : IsOpen);
  },
}));
