import { createActions } from '@koota/core';
import { getPanel } from './panel';
import { IsMinimized, IsOpen, IsWide, Scale, Size } from './traits';

export const panelActions = createActions((world) => ({
  setScale: (value: number) => world.set(getPanel(world), Scale, { value }),
  /** At the widest, a page and the list beside it have rows that can still be read across. */
  resize: (size: { width: number; height: number }) => {
    const panel = getPanel(world);
    const width = Math.round(Math.min(640, Math.max(260, size.width)));
    world.set(panel, Size, { width, height: Math.round(Math.max(314, size.height)) });
    if (width < 440) world.remove(panel, IsWide);
    else world.add(panel, IsWide);
  },
  open: () => world.add(getPanel(world), IsOpen),
  toggle: () => {
    const panel = getPanel(world);
    world.add(panel, world.has(panel, IsOpen) ? IsMinimized : IsOpen);
  },
}));
