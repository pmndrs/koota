import { system, type World } from '@koota/core';
import { getFollowedWorld } from '../worlds/inspected-world';
import { subscribeFollowed } from '../worlds/systems';
import { AppWorld } from '../worlds/traits';
import { isWorldDestroyed } from '../worlds/world-info';
import { getRecording } from './recorded';
import { recordSystems } from './recording';
import { Recording } from './traits';

export const tickRecording = system((world) => getRecording(world)?.tick());

/** Records the systems of the world that is followed and of no other. */
export function subscribeRecording(world: World) {
  subscribeFollowed(world, () => {
    const followed = getFollowedWorld(world);
    const recorded = world.queryFirst(Recording);
    if (recorded === followed) return;
    if (recorded !== undefined) world.remove(recorded, Recording);
    if (followed === undefined) return;
    const app = world.get(followed, AppWorld)!;
    if (!isWorldDestroyed(app)) world.add(followed, Recording(recordSystems(app)));
  });
  // Also when the app no longer lists the world.
  world.onRemove(Recording, (appWorld) => world.get(appWorld, Recording)!.stop());
}
