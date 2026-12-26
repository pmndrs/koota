import { machine, trait } from '@koota/core';

/** The panel. What it shows and points at is kept on its entity. */
export const Panel = trait();

export const IsOpen = trait();
/** Only the tab on screen is left of the panel. */
export const IsMinimized = trait();
export const Visibility = machine({
  states: { open: IsOpen, minimized: IsMinimized },
  initial: IsOpen,
});
