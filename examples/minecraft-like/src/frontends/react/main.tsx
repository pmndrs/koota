import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createWorld } from '../../world';
import { Game } from './game';
import './styles.css';

const world = createWorld();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Game />
    </WorldProvider>
  </StrictMode>
);
