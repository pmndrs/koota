import type { World } from 'koota';
import { WorldProvider } from 'koota/react';
import { useEffect } from 'react';
import { bodyActions } from '../../bodies/actions';
import { NBody } from './n-body';

export function App({ world }: { world: World }) {
  useEffect(() => {
    const bodies = bodyActions(world).initialize();
    return () => {
      for (const body of bodies) if (body.isAlive()) body.destroy();
    };
  }, [world]);

  return (
    <WorldProvider world={world}>
      <NBody />
    </WorldProvider>
  );
}
