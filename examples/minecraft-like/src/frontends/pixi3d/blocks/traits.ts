import { required, trait } from 'koota';
import type { BlockInstances } from './instances';

// The row that draws a block.
export const BlockSlot = trait(required<{ instances: BlockInstances; index: number }>());
// Follows the reveal of a block until it has landed.
export const IsRising = trait();
