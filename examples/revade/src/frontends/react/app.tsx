import type { World } from 'koota';
import { Devtools } from 'koota/devtools/react';
import { WorldProvider } from 'koota/react';
import { useEffect } from 'react';
import { playerActions } from '../../player/actions';
import { Revade } from './revade';

export function App({ world }: { world: World }) {
  useEffect(() => {
    const player = playerActions(world).spawn();
    return () => {
      if (player.isAlive()) player.destroy();
    };
  }, [world]);

  return (
    <WorldProvider world={world}>
      <Revade />
      {import.meta.env.DEV && <Devtools world={world} />}
    </WorldProvider>
  );
}
