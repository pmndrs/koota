import type { Trait, World } from '@koota/core';
import { useEffect, useReducer } from 'react';
import { onTick } from './clock';
import { INITIAL_NAV, transition } from './nav';

/**
 * Runs the navigation machine and tells it when the subject of a detail screen is gone, so a
 * screen never outlives its subject.
 */
export function useNav(world: World, worlds: World[], traits: Trait[]) {
  const [nav, send] = useReducer(transition, INITIAL_NAV);

  useEffect(() => {
    if (nav.screen !== 'entity-detail') return;
    const { entity } = nav;
    return onTick(() => {
      if (!world.has(entity)) send({ type: 'entity-destroyed', entity });
    });
  }, [nav, world]);

  useEffect(() => {
    if (nav.screen === 'trait-detail' && !traits.includes(nav.trait)) {
      send({ type: 'trait-unregistered', trait: nav.trait });
    }
  }, [nav, traits]);

  useEffect(() => {
    if (nav.screen === 'world-detail' && !worlds.includes(nav.world)) {
      send({ type: 'world-destroyed', world: nav.world });
    }
  }, [nav, worlds]);

  return { nav, send };
}
