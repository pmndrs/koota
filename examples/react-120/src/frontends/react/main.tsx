import { WorldProvider } from 'koota/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ballActions } from '../../balls/actions';
import { createWorld } from '../../world';
import { Balls } from './balls';
import './styles.css';

const world = createWorld({ width: window.innerWidth, height: window.innerHeight });
ballActions(world).initialize();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Balls />
    </WorldProvider>
  </StrictMode>
);
