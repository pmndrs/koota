import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { handActions } from '../../hands/actions';
import { createWorld } from '../../world';
import { Cards } from './cards';
import { initializeSpellRenderer } from './spell-art/renderer';
import './styles.css';

const world = createWorld();
handActions(world).initialize();
void initializeSpellRenderer(world).catch((error) =>
  console.warn('Spell art is using its static rendering.', error)
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Cards />
    </WorldProvider>
  </StrictMode>
);
