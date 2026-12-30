import { R, Self, system } from 'koota';
import { MathUtils } from 'three';
import { Reveal } from '../../../terrain/traits';
import { Position } from '../../../transform';
import { BlockSlot, IsRising } from './traits';

// A block grows while it rises two units into place, and slows down as it lands.
export const raiseBlocks = system((world) => {
  world
    .query(IsRising, R(BlockSlot, Position), Self)
    .each(({ instances, index }, { x, y, z }, block) => {
      const cue = block.get(Reveal);
      const t = cue ? MathUtils.clamp((cue.elapsed - cue.delay) / cue.duration, 0, 1) : 1;
      const size = 1 - (1 - t) ** 3;
      instances.place(index, x, y - 2 * (1 - size), z, size);
      if (!cue) block.remove(IsRising);
    });
});
