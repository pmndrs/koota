import { createActions, type Entity } from '@koota/core';
import { getPanel } from '../panel/panel';
import { Pointer, PointsFromPanel, PointsNowhere } from './traits';

export const highlightActions = createActions((world) => ({
  hover: (entity: Entity) => {
    Pointer.enter(world, getPanel(world), PointsFromPanel({ entity }));
  },
  /** Does nothing for a row the mouse is no longer on, or when the app points at the entity. */
  unhover: (entity: Entity) => {
    const panel = getPanel(world);
    if (world.get(panel, PointsFromPanel)?.entity !== entity) return;
    Pointer.enter(world, panel, PointsNowhere);
  },
}));
