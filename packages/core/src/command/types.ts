import type { Entity } from '../entity/types';
import type { TraitInstance } from '../trait/types';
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

/** Work held for later. It takes the world and the entity ahead of its own inputs. */
export type HeldCall = (
  ctx: WorldContext,
  entity: Entity,
  a: any,
  b: any,
  c: any,
  d: any,
  e?: any
) => void;

/** The reconcile phase of a batch, which the query domain owns. It reads above the two marks. */
export type BatchReconcile = (
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  updateStart: number
) => void;

/**
 * What a command that changes several things owes once every write is in place. The commands of
 * a world share these as stacks. Each publishes what it pushed and pops it, so a spawn made inside
 * a hook nests above the command that is still publishing.
 */
export type WriteBatch = {
  /** The traits gained or lost that a query reads. The query domain reconciles them together. */
  traits: TraitInstance[];
  traitCount: number;
  /** Calls for the reconcile phase, five slots each. A call, then its inputs. */
  updates: unknown[];
  updateCount: number;
  /**
   * The notify phase in the order handed over, six slots each. A hook with its target and the
   * hook to emit after it, or a call with its inputs.
   */
  hooks: unknown[];
  hookCount: number;
};
