import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createWorld } from '../../world';
import { App } from './app';
import '../styles.css';

const world = createWorld({ populate: false });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App world={world} />
  </StrictMode>
);
