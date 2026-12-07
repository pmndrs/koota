import { createNBodyWorld } from '@examples/n-body';
import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { NBody } from './n-body';
import './index.css';

const world = createNBodyWorld();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <NBody />
    </WorldProvider>
  </StrictMode>
);
