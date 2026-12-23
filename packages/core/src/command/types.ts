import type { Entity } from '../entity/types';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';

/** Applies one structural change to one entity. */
export type Command = {
  (ctx: WorldContext, entity: Entity, a: any, b: any): void;
  run?: CommandRun;
};

/**
 * Applies the command whose entity is at a place in a list, and may go on with those of the same
 * kind that follow, every stride-th item up to end. It returns the place after the last one it
 * applied. It goes on only while no code of the app has run and no row has moved but its own, so
 * nobody can tell the commands apart from ones applied on their own.
 */
export type CommandRun = (
  ctx: WorldContext,
  list: readonly unknown[],
  at: number,
  end: number,
  stride: number
) => number;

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

/** The reconcile phase of a batch, which the query domain owns. It reads above the three marks. */
export type BatchReconcile = (
  ctx: WorldContext,
  entity: Entity,
  batch: WriteBatch,
  traitStart: number,
  flippedStart: number,
  updateStart: number
) => void;

/**
 * What a command that changes several things owes once every write is in place. The commands of
 * a world share these as stacks. Each publishes what it pushed and pops it before the next command.
 */
export type WriteBatch = {
  /**
   * The traits gained or lost: the plain ones, and the trait a pair or an identifier brought or
   * took with it. The query domain reconciles them together, so a query that reads several of
   * them hears of the change once.
   */
  traits: TraitInstance[];
  traitCount: number;
  /**
   * The traits a machine gave and took. The machine reconciles its own queries that keep a list.
   * Those that keep none hear of these with the traits gained or lost.
   */
  flipped: TraitInstance[];
  flippedCount: number;
  /** Calls for the reconcile phase, five slots each. A call, then its inputs. */
  updates: unknown[];
  updateCount: number;
  /**
   * The notify phase in the order handed over, six slots each. A hook with its target and the
   * hook to emit after it, or a call with its inputs.
   */
  hooks: unknown[];
  hookCount: number;
  /**
   * Lists a change of several traits borrows to gather its traits and their values. The first to
   * ask takes them and hands them back, and one that finds them taken makes its own.
   */
  lentTraits: TraitInstance[] | undefined;
  lentValues: unknown[] | undefined;
};
