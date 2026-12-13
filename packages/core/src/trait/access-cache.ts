import type { Store } from '../storage/types';
import type { World, WorldContext } from '../world/types';
import type { TraitInstance } from './types';

/**
 * The world an access last served and where its trait lives there. It is settled while that
 * world is the only one that holds the trait, and a read or write then takes its world as given.
 * Fields are added on first use, so V8 treats them as constants until they are written again
 * and a settled read goes straight to the store. A second world, a reset or a destroy ends
 * that, and each call then compares its world with the last one.
 */
export class AccessCache {
  declare world: World | undefined;
  declare ctx: WorldContext | undefined;
  declare instance: TraitInstance | undefined;
  declare store: Store | undefined;
  declare masks: Uint32Array[] | undefined;
  declare bitflag: number | undefined;
  declare rows: Uint32Array[] | undefined;
  declare inArchetype: boolean[] | undefined;
  declare settled: boolean | undefined;
  /** Added once if an unpinned table trait promotes to sparse storage, preserving kConst on M1. */
  declare moved: AccessCache | undefined;
  /** Added with the moved cache. True while the trait is out of the tables and that cache serves. */
  declare away: boolean | undefined;
  /** On a moved cache, the table cache it stands in for, which serves again if the trait returns. */
  declare table: AccessCache | undefined;
}

/** Lets go of the world an access remembers, so its next call looks again. */
export function releaseAccessCache(cache: AccessCache) {
  cache.world =
    cache.ctx =
    cache.instance =
    cache.store =
    cache.masks =
    cache.rows =
    cache.inArchetype =
      undefined;
  if (cache.settled) cache.settled = false;
}
