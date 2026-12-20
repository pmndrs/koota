import { useActions, WorldProvider } from 'koota/react';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { playerActions } from '../../player/actions';
import { createWorld } from '../../world';
import { Revade } from './revade';
import '../styles.css';

const world = createWorld();

function Startup() {
  const { spawn } = useActions(playerActions);
  useEffect(() => {
    const player = spawn();
    return () => {
      if (player.isAlive()) player.destroy();
    };
  }, [spawn]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Startup />
      <Revade />
    </WorldProvider>
  </StrictMode>
);
