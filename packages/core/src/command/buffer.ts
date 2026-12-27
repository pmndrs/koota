import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import type { CommandOp } from './ops';
import type { Command, RestWork } from './types';

/**
 * A defer scope holds the world's defer depth. Every structural operation opens one around its
 * work and its hooks, every callback walk opens one around its callbacks and world.defer opens
 * one around a function. Each owner is a call frame, so every scope ends. A for...of loop has no
 * such owner and opens none. While the depth is nonzero, spawn, add, remove, destroy and machine
 * transitions append to the command log instead of running, so an operation completes before the
 * changes its hooks make and a walk never loses a row or the data under it. When the outermost
 * scope ends the world settles: the log applies in call order and the settled callbacks run. The
 * world owns that, since it applies the commands of every domain. See world/settle.
 */
export /* @inline */ function beginDefer(ctx: WorldContext) {
  ctx.deferDepth++;
}

/** Commands and queued callbacks both raise unsettled, so a scope end reads one field. */
export /* @inline */ function endDefer(ctx: WorldContext) {
  if (--ctx.deferDepth === 0 && ctx.unsettled) ctx.settle(ctx);
}

/** Runs a function inside a defer scope and returns its result. */
export function runDeferred<T>(ctx: WorldContext, fn: () => T): T {
  beginDefer(ctx);
  ctx.scopeDepth++;
  let result: T;
  try {
    result = fn();
  } catch (error) {
    ctx.scopeDepth--;
    failDefer(ctx, error);
  }
  ctx.scopeDepth--;
  endDefer(ctx);
  return result;
}

/**
 * Walks and hooks hold rows. An explicit defer scope and the log between commands hold none.
 */
export /* @inline */ function holdsRows(ctx: WorldContext) {
  return ctx.deferDepth !== ctx.scopeDepth;
}

/** Finish queued work without letting a later failure replace the original one. */
export function failDefer(ctx: WorldContext, error: unknown): never {
  if (--ctx.deferDepth === 0 && ctx.unsettled) ctx.settle(ctx, { error });
  throw error;
}

/** Logs a command for one entity. One that names no entity takes the world entity. */
export function deferCommand(
  ctx: WorldContext,
  apply: Command | CommandOp,
  entity: Entity,
  a: unknown,
  b: unknown
) {
  const commands = ctx.commands;
  const count = ctx.commandCount;
  commands[count] = apply;
  commands[count + 1] = entity;
  commands[count + 2] = a;
  commands[count + 3] = b;
  ctx.commandCount = count + 4;
  ctx.unsettled = true;
}

/**
 * Inside a scope the command joins the log. Outside one it applies under a root scope,
 * so a command always applies with the depth held.
 */
export /* @inline */ function runCommand(
  ctx: WorldContext,
  apply: Command,
  entity: Entity,
  a: unknown,
  b: unknown
) {
  if (ctx.deferDepth !== 0) deferCommand(ctx, apply, entity, a, b);
  else runRootCommand(ctx, apply, entity, a, b);
}

/** An entry point that already handled deferral can apply its command directly. */
export /* @inline */ function runRootCommand(
  ctx: WorldContext,
  apply: Command,
  entity: Entity,
  a: unknown,
  b: unknown
) {
  ctx.deferDepth = 1;
  try {
    apply(ctx, entity, a, b);
  } catch (error) {
    failDefer(ctx, error);
  }
  ctx.deferDepth = 0;
  if (ctx.unsettled) ctx.settle(ctx);
}

/**
 * Asks for work to run once the world is next at rest. A domain hands over work that moves rows
 * or changes a storage, which no open walk or scope may see. Asking twice for the same work runs
 * it once.
 */
export function runAtRest(ctx: WorldContext, work: RestWork) {
  if (!ctx.atRest.includes(work)) ctx.atRest.push(work);
  ctx.unsettled = true;
}

/**
 * Asks for work that moves rows on the engine's own account to run at the app's next structural
 * change. Rows move only when the app changes them, so a read can leave the rows it was handed
 * alone until then. Asking twice for the same work runs it once.
 */
export function runAtChange(ctx: WorldContext, work: RestWork) {
  if (!ctx.atChange.includes(work)) ctx.atChange.push(work);
  ctx.changeMark = ctx.archetypes.revision;
  ctx.unsettled = true;
}

/**
 * World wide operations cannot run while a defer scope may still hold commands. This is checked
 * in every build, since a reset under a walk corrupts the walk.
 */
export function assertOutsideDefer(ctx: WorldContext, operation: string) {
  if (ctx.deferDepth !== 0) {
    throw new Error(
      `Koota: [DEFER_SCOPE] ${operation} cannot run inside a walk, a hook or world.defer. Finish the scope first.`
    );
  }
}
