import { Global, R, system } from 'koota';
import { Controls } from '../../../input/traits';
import { Time } from '../../../time/traits';
import { Position } from '../../../transform';
import { ColliderOutline, DebugOverlay } from './traits';

export const syncDebug = system((world) => {
  world.query(R(Position, ColliderOutline)).each(({ x, y, z }, outline) => {
    outline.position.set(x, y, z);
  });

  world
    .query(R(Global(DebugOverlay, Time, Controls)))
    .each((overlay, { current, delta }, { x, y, jump }) => {
      overlay.replaceChildren(
        `Current Time: ${(current / 1000).toFixed(2)} s\n`,
        `Delta Time: ${(delta * 1000).toFixed(4)} ms\n`,
        `Move: ${x.toFixed(2)}, ${y.toFixed(2)}\n`,
        `Jump: ${jump ? 'yes' : 'no'}`
      );
    });
});
