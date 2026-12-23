import type { Trait, World } from '@koota/core';
import { createContext, useContext, useEffect, useReducer } from 'react';
import { hasArchetype } from '../model/archetypes';
import { hasQuery } from '../model/queries';
import { onTick } from './clock';
import { INITIAL_NAV, type NavEvent, transition } from './nav';

const SendContext = createContext<((event: NavEvent) => void) | null>(null);

export const SendProvider = SendContext.Provider;

/** Lets any row open what it stands for by sending an event to the navigation machine. */
export function useSend() {
  const send = useContext(SendContext);
  if (!send) throw new Error('useSend must be used within devtools');
  return send;
}

/**
 * Runs the navigation machine and tells it when the subject of a detail screen is gone, so a
 * screen never outlives its subject.
 */
export function useNav(world: World, worlds: World[], traits: Trait[]) {
  const [nav, send] = useReducer(transition, INITIAL_NAV);

  useEffect(
    () =>
      onTick(() => {
        if (nav.screen === 'entity-detail' && !world.has(nav.entity)) {
          send({ type: 'entity-destroyed', entity: nav.entity });
        } else if (nav.screen === 'archetype-detail' && !hasArchetype(world, nav.archetype)) {
          send({ type: 'archetype-dropped', archetype: nav.archetype });
        } else if (nav.screen === 'query-detail' && !hasQuery(world, nav.query)) {
          send({ type: 'query-dropped', query: nav.query });
        }
      }),
    [nav, world]
  );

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
