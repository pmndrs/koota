import type { World } from '@koota/core';
import { createContext } from './ui/view';

export const AppWorldContext = createContext<World | null>(null);

/** The world of the app that is inspected. `getDevtools` gives the one the devtools keep their state in. */
export function getAppWorld(): World {
  return AppWorldContext.get()!;
}
