import type { Entity, World } from '@koota/core';
import { ShowsEntity } from '../navigation/traits';
import { getPanel } from '../panel/panel';
import { PointsFromApp, PointsFromPanel } from './traits';

/** The entity the mouse is on, in the panel or in the app. */
export function getHovered(world: World): Entity | undefined {
  const panel = getPanel(world);
  return (world.get(panel, PointsFromPanel) ?? world.get(panel, PointsFromApp))?.entity;
}

/** The entity on screen is the one that is selected. */
export function getSelected(world: World): Entity | undefined {
  return world.get(getPanel(world), ShowsEntity)?.entity;
}
