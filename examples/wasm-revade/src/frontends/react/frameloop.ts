import { useWorld } from 'koota/react';
import { useEffect } from 'react';
import { simulate } from '../../schedule';
import { syncTransforms } from './systems/sync-transforms';
import { Keyboard, Time } from '../../traits';
import { useAnimationFrame } from './utils/use-animation-frame';

/** The keys the game reads, by the field of the Keyboard trait they hold down. */
const bindings: Record<string, 'left' | 'right' | 'up' | 'down' | 'fire'> = {
  arrowleft: 'left',
  a: 'left',
  arrowright: 'right',
  d: 'right',
  arrowup: 'up',
  w: 'up',
  arrowdown: 'down',
  s: 'down',
  ' ': 'fire',
};

export function Frameloop() {
  const world = useWorld();

  // Run our frameloop! Wasm has no clock, so the time goes in first.
  useAnimationFrame(() => {
    world.set(Time, { now: performance.now() });
    simulate(world);
    syncTransforms(world);
  });

  // Sync keyboard input to the world
  useEffect(() => {
    const hold = (down: number) => (e: KeyboardEvent) => {
      const field = bindings[e.key.toLowerCase()];
      if (field !== undefined) world.set(Keyboard, { [field]: down });
    };
    const downHandler = hold(1);
    const upHandler = hold(0);

    window.addEventListener('keydown', downHandler);
    window.addEventListener('keyup', upHandler);

    return () => {
      window.removeEventListener('keydown', downHandler);
      window.removeEventListener('keyup', upHandler);
    };
  }, [world]);

  return null;
}
