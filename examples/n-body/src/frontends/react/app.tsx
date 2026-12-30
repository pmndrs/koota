import type { World } from 'koota';
import { Devtools } from 'koota/devtools/react';
import { WorldProvider } from 'koota/react';
import { useEffect } from 'react';
import { bodyActions } from '../../bodies/actions';
import { NBody } from './n-body';

export function App({ world }: { world: World }) {
  useEffect(() => {
    const { initialize, clear } = bodyActions(world);
    initialize();
    return clear;
  }, [world]);

  return (
    <WorldProvider world={world}>
      <NBody />
      {import.meta.env.DEV && <Devtools world={world} />}
    </WorldProvider>
  );
}
