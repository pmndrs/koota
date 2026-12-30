import type { World } from 'koota';
import { Devtools } from 'koota/devtools/react';
import { WorldProvider } from 'koota/react';
import { useEffect } from 'react';
import { ballActions } from '../../balls/actions';
import { Bounds } from '../../balls/traits';
import { Balls } from './balls';

export function App({ world }: { world: World }) {
  useEffect(() => {
    world.set(Bounds, { width: window.innerWidth, height: window.innerHeight });
    const balls = ballActions(world).initialize();
    return () => {
      for (const ball of balls) if (ball.isAlive()) ball.destroy();
    };
  }, [world]);

  return (
    <WorldProvider world={world}>
      <Balls />
      {import.meta.env.DEV && <Devtools world={world} />}
    </WorldProvider>
  );
}
