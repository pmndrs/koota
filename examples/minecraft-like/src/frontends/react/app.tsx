import type { World } from 'koota';
import { WorldProvider } from 'koota/react';
import { useEffect } from 'react';
import { sceneActions } from '../../scene/actions';
import { Game } from './game';

export function App({ world }: { world: World }) {
  useEffect(() => {
    const entities = sceneActions(world).initialize();
    return () => {
      for (const entity of entities) if (entity.isAlive()) entity.destroy();
    };
  }, [world]);

  return (
    <WorldProvider world={world}>
      <Game />
    </WorldProvider>
  );
}
