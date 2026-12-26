import { machine, trait } from '@koota/core';

/** The panel. What it shows and points at is kept on its entity. */
export const Panel = trait();

/** How large the panel shows. */
export const Scale = trait({ value: 1 });

/** How much room the panel has, in its own pixels. It starts with the least that it can have. */
export const Size = trait({ width: 260, height: 314 });
/** There is room for a page beside the list that it was opened from. */
export const IsWide = trait();

export const IsOpen = trait();
/** Only the tab on screen is left of the panel. */
export const IsMinimized = trait();
export const Visibility = machine({
  states: { open: IsOpen, minimized: IsMinimized },
  initial: IsOpen,
});
