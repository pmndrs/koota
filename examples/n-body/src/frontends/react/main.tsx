import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createWorld } from '../../world';
import { App } from './app';

const world = createWorld();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App world={world} />
  </StrictMode>
);
