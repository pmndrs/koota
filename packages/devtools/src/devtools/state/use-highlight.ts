import type { Entity, World } from '@koota/core';
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { onTick } from './clock';
import { createHighlight, type Highlight } from './highlight';
import type { NavEvent } from './nav';

const HighlightContext = createContext<Highlight | null>(null);

export const HighlightProvider = HighlightContext.Provider;

/** Keeps the highlight tags on a world while the panel is mounted. */
export function useHighlight(
  world: World,
  selected: Entity | null,
  isInspecting: boolean,
  send: (event: NavEvent) => void
): Highlight {
  const highlight = useMemo(() => createHighlight(world, send), [world, send]);

  // Runs before connecting, which may find an entity the app has already selected.
  useEffect(() => highlight.select(selected), [highlight, selected]);

  useEffect(() => highlight.inspect(isInspecting), [highlight, isInspecting]);

  useEffect(() => {
    const disconnect = highlight.connect();
    const stop = onTick(highlight.sync);
    return () => {
      stop();
      disconnect();
    };
  }, [highlight]);

  return highlight;
}

/** The entity the app points at, or null. */
export function usePointed(): Entity | null {
  const { subscribe, getPointed } = useEntityHover();
  return useSyncExternalStore(subscribe, getPointed);
}

export function useEntityHover(): Highlight {
  const highlight = useContext(HighlightContext);
  if (!highlight) throw new Error('useEntityHover must be used within devtools');
  return highlight;
}
