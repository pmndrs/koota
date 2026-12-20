import { useWorld, WorldProvider } from 'koota/react';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { handActions } from '../../hands/actions';
import { createWorld } from '../../world';
import { Cards } from './cards';
import { initializeSpellRenderer } from '../spell-art/renderer';
import '../styles.css';

const world = createWorld();

function Startup() {
  const world = useWorld();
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
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Startup />
      <Cards />
    </WorldProvider>
  </StrictMode>
);
