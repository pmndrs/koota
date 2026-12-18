import { simulate } from '../../schedule';
import { syncBallTransform } from './sync-ball-transform';
import { useWorld } from 'koota/react';
import { useEffect } from 'react';
import { traits } from '../../balls';
import { useAnimationFrame } from './utils/use-animation-frame';

const { Pointer, Time, Wall } = traits;

export function FrameLoop() {
  const world = useWorld();

  // Wasm has no clock, so the time goes in first.
  useAnimationFrame(() => {
    world.set(Time, { now: performance.now() });
    simulate(world);
    syncBallTransform(world);
  });

  // Sync pointer from window to world
  useEffect(() => {
    const handler = (event: PointerEvent) => {
      world.set(Pointer, { x: event.clientX, y: event.clientY });
    };
    window.addEventListener('pointermove', handler, { capture: true });
    return () => window.removeEventListener('pointermove', handler, { capture: true });
  }, [world]);

  // Sync wall size to the window size
  useEffect(() => {
    const set = () => {
      world.set(Wall, { width: window.innerWidth, height: window.innerHeight });
    };
    set();
    window.addEventListener('resize', set);
    return () => window.removeEventListener('resize', set);
  }, [world]);

  return null;
}
