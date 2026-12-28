import type { World } from 'koota';
import { WorldProvider } from 'koota/react';
import { useEffect } from 'react';
import { bodyActions } from '../../bodies/actions';
import { NBody } from './n-body';

export function App({ world }: { world: World }) {
  useEffect(() => {
    const center = bodyActions(world).initialize();
    return () => {
      if (center.isAlive()) center.destroy();
    };
  }, [world]);

  return (
    <WorldProvider world={world}>
      <NBody />
    </WorldProvider>
  );
}
