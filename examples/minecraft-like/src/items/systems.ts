import { Global, R, system } from 'koota';
import { Time } from '../time/traits';
import { Position } from '../transform';
import { itemActions } from './actions';
import { Mining, ToolSwing } from './traits';

export const updateToolSwing = system((world) => {
  const { mineBlock } = itemActions(world);

  world.query(ToolSwing, R(Global(Time))).each((swing, { delta }) => {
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
});
