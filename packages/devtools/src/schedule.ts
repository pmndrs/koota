import { system } from '@koota/core';
import { followApp } from './highlight/systems';
import { closeGoneScreens } from './navigation/systems';
import { tickRecording } from './systems/systems';
import { dropDestroyedWorlds } from './worlds/systems';

/**
 * Catches up with the app. A hook could report all of this, but it would cost the app time on every
 * change, and looking a few times a second does not.
 */
export const runSchedule = system((world) => {
  dropDestroyedWorlds(world);
  closeGoneScreens(world);
  followApp(world);
  tickRecording(world);
});
