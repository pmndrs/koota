import type { World } from 'koota';
import { Devtools } from 'koota/devtools/react';
import { WorldProvider } from 'koota/react';
import { useEffect } from 'react';
import { handActions } from '../../hands/actions';
import { initializeSpellRenderer } from '../spell-art/renderer';
import { Cards } from './cards';

export function App({ world }: { world: World }) {
  useEffect(() => {
    const hand = handActions(world).initialize();
    const controller = new AbortController();
    void initializeSpellRenderer(world, controller.signal).catch((error) => {
      if (!controller.signal.aborted) console.warn('Spell art is using its static rendering.', error);
    });
    return () => {
      controller.abort();
      if (hand.isAlive()) hand.destroy();
    };
  }, [world]);

  return (
    <WorldProvider world={world}>
      <Cards />
      {import.meta.env.DEV && <Devtools world={world} />}
    </WorldProvider>
  );
}
