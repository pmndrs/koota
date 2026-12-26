import { system, whenSettled, type World } from '@koota/core';
import { worldActions } from './actions';
import { Inspects, IsFollowing } from './traits';

export const dropDestroyedWorlds = system((world) => worldActions(world).dropDestroyed());

/** Calls back when another world of the app may be followed, or none is. */
export function subscribeFollowed(world: World, callback: () => void) {
  const follow = whenSettled(callback);
  world.onChange(Inspects, follow);
  world.onAdd(IsFollowing, follow);
  world.onRemove(IsFollowing, follow);
}
