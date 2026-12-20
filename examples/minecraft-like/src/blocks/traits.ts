import { trait } from 'koota';
import type { BlockKindName } from './kinds';
import { BlockGrid } from './grid';

export const Block = trait();
export const BlockDamage = trait({ hits: 0, hitsToBreak: 3 });

export const BlockKind = trait({ kind: 'dirt' as BlockKindName });
// World trait: every block entity indexed by cell.
export const Blocks = trait(() => new BlockGrid());
