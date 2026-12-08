import type { World } from 'koota';
import { Pointer } from '../input/traits';
import { Time } from '../time/traits';
import { Position } from '../transform';
import { itemActions } from './actions';
import { Mining, ToolSwing } from './traits';

// The primary button swings on press, like Minecraft's attack key, and lets go of any mined block
// on release.
export function subscribeToolSwing(world: World) {
  const { swingTool, stopMining } = itemActions(world);
  let heldButtons = 0;

  return world.onChange(Pointer, () => {
    const { buttons } = world.get(Pointer)!;
    const pressedButtons = buttons & ~heldButtons;
    const releasedButtons = heldButtons & ~buttons;
    heldButtons = buttons;

    if (pressedButtons & 1) swingTool();
    if (releasedButtons & 1) stopMining();
  });
}

export function updateToolSwing(world: World) {
  const { delta } = world.get(Time)!;
  const { mineBlock } = itemActions(world);

  world.query(ToolSwing).each((swing) => {
    swing.elapsed += delta;
  });

  world.query(ToolSwing).forEach((entity) => {
    const { elapsed, duration } = entity.get(ToolSwing)!;
    if (elapsed < duration) return;

    entity.remove(ToolSwing);

    // Holding on a block lands one hit per swing.
    const block = entity.targetFor(Mining);
    const blockPosition = block?.get(Position);
    if (!block || !blockPosition) return;

    mineBlock(block, blockPosition);
    if (world.has(block)) entity.add(ToolSwing({ elapsed: elapsed - duration }));
  });
}
