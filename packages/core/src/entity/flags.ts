import type { WorldContext } from '../world/types';
import { setPage } from './page-table';

/**
 * Sets a bit of the flags an entity id carries. Bit 1 marks an id that a relation has pointed at.
 * Destroy releases sources only for an id that carries it, so an entity nothing ever pointed at
 * skips that work. It stays with the id, so a later entity on it only pays a check that finds
 * nothing. Bit 2 marks an entity that waits in a destroy cascade. See relation/cascade.ts. Bit 4
 * marks an entity whose queries as a target have subscribers. They go when it is destroyed, so it
 * is destroyed on its own and not among the rows nobody is told about. Bit 8 marks an entity that
 * has had a subscriber of its own, on a trait or a machine, and is cleared with them when it is
 * destroyed.
 */
export function flagEntity(ctx: WorldContext, id: number, bit: 1 | 4 | 8) {
  const flags =
    ctx.entityFlags[id >>> 10] ?? setPage(ctx.entityFlags, id >>> 10, new Uint8Array(1024));
  flags[id & 1023] |= bit;
}

/**
 * Whether an entity can have subscribers of its own. A spawn or destroy of one that cannot tells
 * only who follows its traits on every entity, whatever follows them on another.
 */
export /* @inline @pure */ function hasOwnSubscribers(ctx: WorldContext, id: number): boolean {
  const flags = ctx.entityFlags[id >>> 10];
  return flags !== undefined && (flags[id & 1023] & 8) !== 0;
}
