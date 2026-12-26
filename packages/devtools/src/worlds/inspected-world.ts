import type { Entity, World } from '@koota/core';
import { getPanel } from '../panel/panel';
import { AppWorld, Inspects, IsFollowing } from './traits';

/** The world of the app that the panel looks into. There is none before the app gives one. */
export function getInspectedWorld(world: World): World | undefined {
  const inspected = world.targetFor(getPanel(world), Inspects);
  return inspected && world.get(inspected, AppWorld);
}

/** The world that is inspected, while the panel is in use. */
export function getFollowedWorld(world: World): Entity | undefined {
  const panel = getPanel(world);
  return world.has(panel, IsFollowing) ? world.targetFor(panel, Inspects) : undefined;
}
