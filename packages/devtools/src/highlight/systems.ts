import { system, whenSettled, type World } from '@koota/core';
import { navigationActions } from '../navigation/actions';
import { PicksEntity, Screen } from '../navigation/traits';
import { getPanel } from '../panel/panel';
import { IsDevtoolsHovered, IsDevtoolsSelected } from '../tags/traits';
import { AppWorld, Inspects } from '../worlds/traits';
import { disconnect, followInspected, tagApp } from './connection';
import { getHovered, getSelected } from './highlighted';
import {
  Connection,
  IsFollowing,
  Pointer,
  PointsFromApp,
  PointsFromPanel,
  PointsNowhere,
} from './traits';

/**
 * Notices the tags that the app has taken away. A hook on their removal would make the world
 * destroy its entities one by one on reset.
 */
export const followApp = system((world) => {
  const followed = world.queryFirst(Connection);
  if (followed === undefined) return;

  const app = world.get(followed, AppWorld)!;
  const [hovered, selected] = [getHovered(world), getSelected(world)];
  if (hovered !== undefined && !(app.has(hovered) && app.has(hovered, IsDevtoolsHovered))) {
    Pointer.enter(world, getPanel(world), PointsNowhere);
  }
  if (selected !== undefined && !(app.has(selected) && app.has(selected, IsDevtoolsSelected))) {
    navigationActions(world).close();
  }

  if (!world.get(followed, Connection)!.hasReset()) return;
  world.remove(followed, Connection);
  followInspected(world);
});

/** Keeps the app in step with the screen and the pointer of the panel. */
export function subscribeHighlight(world: World) {
  world.onTransition(Pointer, (_panel, _from, _to, previous) => {
    tagApp(world, previous && 'entity' in previous ? { hovered: previous.entity } : {});
  });

  world.onTransition(getPanel(world), Screen, (panel, from, to, previous) => {
    tagApp(world, previous && 'entity' in previous ? { selected: previous.entity } : {});
    // The rows of the last screen are gone. In the app the mouse may still be on an entity, which
    // counts for as long as the panel inspects.
    const hasPicked = from === PicksEntity && to !== PicksEntity;
    if (world.has(panel, PointsFromPanel) || (hasPicked && world.has(panel, PointsFromApp))) {
      Pointer.enter(world, panel, PointsNowhere);
    }
  });

  const follow = whenSettled(() => followInspected(world));
  world.onChange(Inspects, follow);
  world.onAdd(IsFollowing, follow);
  world.onRemove(IsFollowing, follow);
  // Also when the app no longer lists the world.
  world.onRemove(Connection, (appWorld) => disconnect(world, appWorld));
}
