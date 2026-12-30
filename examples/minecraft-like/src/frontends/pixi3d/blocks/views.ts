import type { World } from 'koota';
import type { BlockKindName } from '../../../blocks/kinds';
import { Block, BlockDamage, BlockKind } from '../../../blocks/traits';
import { Reveal } from '../../../terrain/traits';
import { Position } from '../../../transform';
import type { BlockInstances } from './instances';
import { BlockSlot, IsRising } from './traits';

/** Gives every block a row to draw it. Blocks already in the world get none. */
export function attachBlocks(world: World, instancesOf: Record<BlockKindName, BlockInstances>) {
  world.onEnter([Block, BlockKind, Position], (block) => {
    const instances = instancesOf[block.get(BlockKind)!.kind];
    const index = instances.add(block);
    block.add(BlockSlot({ instances, index }));
    if (block.has(Reveal)) {
      block.add(IsRising);
    } else {
      const { x, y, z } = block.get(Position)!;
      instances.place(index, x, y, z, 1);
    }
  });

  world.onRemove(BlockSlot, (block) => {
    const { instances, index } = block.get(BlockSlot)!;
    const moved = instances.remove(index);
    if (moved !== undefined) moved.get(BlockSlot)!.index = index;
  });

  // Blocks darken as they take hits.
  world.onChange(BlockDamage, (block) => {
    const slot = block.get(BlockSlot);
    const { hits, hitsToBreak } = block.get(BlockDamage)!;
    slot?.instances.tint(slot.index, 1 - 0.6 * (hits / hitsToBreak));
  });
}
