import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';

/** Applies one structural change to one entity. */
export type Command = (ctx: WorldContext, entity: Entity, a: any, b: any) => void;

/**
 * Work that needs the world at rest, with no scope open and every command applied. It returns
 * true to run again the next time the world rests.
 */
export type RestWork = (ctx: WorldContext) => boolean | void;

/** Shared by subscriptions using one wrapper in one world. */
export type SettledCallback = {
  update: () => void;
  version: number;
  pending: number;
  /** The round that owns the queue entry, or -1 when idle. */
  round: number;
};
