import type { World } from '@koota/core';
import { getPanel } from '../panel/panel';
import { AppWorld, Inspects } from './traits';

/** The world of the app that the panel looks into. There is none before the app gives one. */
export function getInspectedWorld(world: World): World | undefined {
  const inspected = world.targetFor(getPanel(world), Inspects);
  return inspected && world.get(inspected, AppWorld);
}
