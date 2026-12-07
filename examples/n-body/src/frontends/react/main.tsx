import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { bodyActions, createWorld } from '../../index';
import { NBody } from './n-body';

const world = createWorld();
bodyActions(world).initialize();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <NBody />
    </WorldProvider>
  </StrictMode>
);
