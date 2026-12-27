import type { Entity } from '@koota/core';
import { useActions, useTrait, useWorld } from '@koota/react';
import { useEffect } from 'react';
import { highlightActions } from '../../highlight/actions';
import { PointsFromApp } from '../../highlight/traits';
import { getPanel } from '../../panel/panel';

/** The entity of the panel, for the state that is kept on it. */
export function usePanel(): Entity {
  return getPanel(useWorld());
}

/** The entity the app points at. */
export function usePointed(): Entity | undefined {
  return useTrait(usePanel(), PointsFromApp)?.entity;
}

/** Points at an entity while the mouse is on its row, and stops when the row goes. */
export function useHover(entity: Entity) {
  const { hover, unhover } = useActions(highlightActions);
  useEffect(() => () => unhover(entity), [unhover, entity]);
  return { onMouseEnter: () => hover(entity), onMouseLeave: () => unhover(entity) };
}
