import { createGalaxyWorld } from '@examples/galaxy';
import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Galaxy } from './galaxy';
import './index.css';

const world = createGalaxyWorld();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Galaxy />
    </WorldProvider>
  </StrictMode>
);
