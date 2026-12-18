import type { DefinitionMeta } from '../meta';
import type { World } from '../world/types';

/** A function of the world whose queries resolve to views of its own while it runs. */
export type System<A extends unknown[] = [], R = void> = {
  readonly meta?: DefinitionMeta;
  (world: World, ...args: A): R;
};
