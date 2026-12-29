import type { Entity, World } from '@koota/core';
import { highlightActions } from '../../highlight/actions';
import { PointsFromApp } from '../../highlight/traits';
import { getPanel } from '../../panel/panel';
import { createContext, onLeave } from './ui/view';

export const DevtoolsContext = createContext<World | null>(null);

/** The world that the devtools keep their state in. */
export function getDevtools(): World {
  return DevtoolsContext.get()!;
}

/** The entity the app points at. */
export function followPointed(): () => Entity | undefined {
  const world = getDevtools();
  const panel = getPanel(world);
  return () => world.get(panel, PointsFromApp)?.entity;
}

/** Points at an entity while the mouse is on its row, and stops when the row goes. */
export function pointAt(entity: Entity) {
  const { hover, unhover } = highlightActions(getDevtools());
  onLeave(() => unhover(entity));
  return { onmouseenter: () => hover(entity), onmouseleave: () => unhover(entity) };
}
