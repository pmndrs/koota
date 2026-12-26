import { system, whenSettled, type World } from '@koota/core';
import { IsMinimized } from '../panel/traits';
import { Inspects } from '../worlds/traits';
import { navigationActions } from './actions';
import { isInspecting } from './screen';

/** A screen never outlives what it is about. */
export const closeGoneScreens = system((world) => navigationActions(world).closeGone());

/** Closes the screens that the rest of the devtools leave no reason for. */
export function subscribeScreenClose(world: World) {
  const { close } = navigationActions(world);

  // A page is about something in one world.
  world.onChange(Inspects, whenSettled(close));

  // Nothing would say that a panel put away still inspects.
  world.onAdd(
    IsMinimized,
    whenSettled(() => {
      if (isInspecting(world)) close();
    })
  );
}
