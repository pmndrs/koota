import type { Entity, World } from '@koota/core';
import { Panel } from './traits';

/** The one panel of the devtools. */
export function getPanel(world: World): Entity {
  return world.queryFirst(Panel)!;
}
