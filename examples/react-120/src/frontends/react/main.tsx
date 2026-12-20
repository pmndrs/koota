import { useWorld, WorldProvider } from 'koota/react';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ballActions } from '../../balls/actions';
import { Bounds } from '../../balls/traits';
import { createWorld } from '../../world';
import { Balls } from './balls';
import '../styles.css';

const world = createWorld();

function Startup() {
  const world = useWorld();
  useEffect(() => {
    world.set(Bounds, { width: window.innerWidth, height: window.innerHeight });
    const balls = ballActions(world).initialize();
    return () => {
      for (const ball of balls) if (ball.isAlive()) ball.destroy();
    };
  }, [world]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorldProvider world={world}>
      <Startup />
      <Balls />
    </WorldProvider>
  </StrictMode>
);
