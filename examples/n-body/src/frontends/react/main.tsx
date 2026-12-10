import { useActions, WorldProvider } from 'koota/react';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { bodyActions } from '../../bodies/actions';
import { createWorld } from '../../world';
import { NBody } from './n-body';

const world = createWorld();

function Startup() {
  const { initialize } = useActions(bodyActions);
  useEffect(() => {
    const bodies = initialize();
    return () => {
      for (const body of bodies) if (body.isAlive()) body.destroy();
    };
  }, [initialize]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Startup />
      <NBody />
    </WorldProvider>
  </StrictMode>
);
