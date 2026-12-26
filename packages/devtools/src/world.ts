import type { World } from '@koota/core';
import { createWorld as createIsolatedWorld } from '@koota/core/src/isolated';
import { subscribeHighlight } from './highlight/systems';
import { Pointer } from './highlight/traits';
import { subscribeScreenClose } from './navigation/systems';
import { Screen, ScreenMemory, Trail } from './navigation/traits';
import { IsMinimized, IsOpen, Panel } from './panel/traits';
import { worldActions } from './worlds/actions';
import { AppWorlds } from './worlds/traits';

/**
 * The world the devtools keep their own state in. It is isolated, since the devtools run inside of
 * an app and must leave its entity ids alone.
 */
export function createWorld(apps: readonly World[], { isOpen = true } = {}): World {
  const world = createIsolatedWorld();
  const visibility = isOpen ? IsOpen : IsMinimized;
  world.spawn(Panel, AppWorlds, Screen, ScreenMemory, Trail, Pointer, visibility);
  subscribeScreenClose(world);
  subscribeHighlight(world);
  worldActions(world).list(apps);
  return world;
}
