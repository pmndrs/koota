import type { Entity } from '@koota/core';
import { useTrait, useWorld } from '@koota/react';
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
