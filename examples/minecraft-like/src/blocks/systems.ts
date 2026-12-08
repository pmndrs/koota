import type { World } from 'koota';
import { Position } from '../transform';
import { Block, Blocks } from './traits';

export function subscribeBlockGrid(world: World) {
  const grid = world.get(Blocks)!;
  world.onEnter([Block, Position], (block) => grid.set(block, block.get(Position)!));
  world.onExit([Block, Position], (block) => grid.delete(block));
}
