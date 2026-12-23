import type { Entity, World } from '@koota/core';
import { createContext, useContext, useEffect, useMemo } from 'react';
import { onTick } from './clock';
import { createHighlight, type Highlight } from './highlight';

const HighlightContext = createContext<Highlight | null>(null);

export const HighlightProvider = HighlightContext.Provider;

/** Keeps the highlight tags on a world while the panel is mounted. */
export function useHighlight(world: World, selected: Entity | null): Highlight {
  const highlight = useMemo(() => createHighlight(world), [world]);

  useEffect(() => {
    const stop = onTick(highlight.sync);
    return () => {
      stop();
      highlight.clear();
    };
  }, [highlight]);

  useEffect(() => highlight.select(selected), [highlight, selected]);

  return highlight;
}

export function useEntityHover(): Highlight {
  const highlight = useContext(HighlightContext);
  if (!highlight) throw new Error('useEntityHover must be used within devtools');
  return highlight;
}
