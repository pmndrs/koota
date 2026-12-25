import type { World } from '@koota/core';
import { createContext, useContext } from 'react';

const AppWorldContext = createContext<World | null>(null);

export const AppWorldProvider = AppWorldContext.Provider;

/** The world of the app that is inspected. `useWorld` gives the one the devtools keep their state in. */
export function useAppWorld(): World {
  const world = useContext(AppWorldContext);
  if (!world) throw new Error('useAppWorld must be used within devtools');
  return world;
}
