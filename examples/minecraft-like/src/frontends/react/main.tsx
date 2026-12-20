import { useActions, WorldProvider } from 'koota/react';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { sceneActions } from '../../scene/actions';
import { createWorld } from '../../world';
import { Game } from './game';
import '../styles.css';

const world = createWorld({ populate: false });

function Startup() {
  const { initialize } = useActions(sceneActions);
  useEffect(() => {
    const entities = initialize();
    return () => {
      for (const entity of entities) if (entity.isAlive()) entity.destroy();
    };
  }, [initialize]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Startup />
      <Game />
    </WorldProvider>
  </StrictMode>
);
