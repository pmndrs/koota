import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { bodyActions } from '../../bodies/actions';
import { createWorld } from '../../world';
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
