import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { playerActions } from '../../player/actions';
import { createWorld } from '../../world';
import { Revade } from './revade';
import './styles.css';

const world = createWorld();
playerActions(world).spawn();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Revade />
    </WorldProvider>
  </StrictMode>
);
