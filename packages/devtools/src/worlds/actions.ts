import { createActions, type Entity, type World } from '@koota/core';
import { getPanel } from '../panel/panel';
import { isWorldDestroyed } from './world-info';
import { AppWorld, AppWorldId, AppWorlds, Inspects, IsFollowing, ListedIn } from './traits';

export const worldActions = createActions((world) => {
  const inspect = (appWorld: Entity) => {
    const panel = getPanel(world);
    if (!world.has(panel, Inspects(appWorld))) world.add(panel, Inspects(appWorld));
  };

  /**
   * Drops the worlds that are gone, since a destroyed world never comes back. The last one stays,
   * or there would be nothing to show. The first takes over from one that was inspected.
   */
  const dropDestroyed = () => {
    const panel = getPanel(world);
    const listed = world.get(panel, AppWorlds)!;
    for (const appWorld of listed.toArray()) {
      if (listed.length > 1 && isWorldDestroyed(world.get(appWorld, AppWorld)!)) {
        world.destroy(appWorld);
      }
    }
    const first = listed.at(0);
    if (first !== undefined && world.targetFor(panel, Inspects) === undefined) inspect(first);
  };

  return {
    inspect,
    dropDestroyed,

    follow: () => world.add(getPanel(world), IsFollowing),
    /** Leaves the app as if the devtools had never been there. */
    unfollow: () => world.remove(getPanel(world), IsFollowing),

    /** Takes the worlds of the app. The one that is inspected stays so while it is among them. */
    list: (apps: readonly World[]) => {
      const panel = getPanel(world);
      const listed = world.get(panel, AppWorlds)!;
      const order = new Map<Entity, number>();
      for (const app of apps) {
        const appWorld =
          world.lookup(AppWorldId(app.id)) ??
          world.spawn(AppWorld(app), AppWorldId(app.id), ListedIn(panel));
        if (!order.has(appWorld)) order.set(appWorld, order.size);
      }

      const appWorlds = listed.toArray();
      for (const appWorld of appWorlds) if (!order.has(appWorld)) world.destroy(appWorld);
      if (listed.toArray().some((appWorld, i) => order.get(appWorld) !== i)) {
        listed.sort((a, b) => order.get(a)! - order.get(b)!);
      }
      dropDestroyed();
    },
  };
});
