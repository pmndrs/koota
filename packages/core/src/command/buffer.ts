import { discardReservedSpawns } from '../entity/destroy';
import { isEntityAllocated } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { takeSettledCallback } from './settled';
import type { Command, RestWork } from './types';

/**
 * A defer scope holds the world's defer depth. Every structural operation opens one around its
 * work and its hooks, every callback walk opens one around its callbacks and world.defer opens
 * one around a function. Each owner is a call frame, so every scope ends. A for...of loop has no
 * such owner and opens none. While the depth is nonzero, spawn, add, remove, destroy and machine
 * transitions append to the command log instead of running, so an operation completes before the
 * changes its hooks make and a walk never loses a row or the data under it. When the outermost
 * scope ends the log applies in call order and the settled callbacks run.
 */
export /* @inline */ function beginDefer(ctx: WorldContext) {
  ctx.deferDepth++;
}

/** Commands and queued callbacks both raise unsettled, so a scope end reads one field. */
export /* @inline */ function endDefer(ctx: WorldContext) {
  if (--ctx.deferDepth === 0 && ctx.unsettled) settleWorld(ctx);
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
  if (--ctx.deferDepth === 0 && ctx.unsettled) settleWorld(ctx, { error });
  throw error;
}

/** Logs a command for one entity. One that names no entity takes the world entity. */
export function deferCommand(
  ctx: WorldContext,
  apply: Command,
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
  if (ctx.unsettled) settleWorld(ctx);
}

/**
 * Applies the log in waves. A wave is the commands queued so far and hooks append to the next
 * one, so a chain of hook driven changes costs one wave per link. Callbacks run once the log is
 * empty and their changes start the next round. The wave limit only stops a hook that undoes the
 * change it observes, where a recursive call would have overflowed the stack. Errors are recorded
 * while both queues finish, then the first error is rethrown.
 */
export function settleWorld(ctx: WorldContext, failure?: { error: unknown }) {
  let waves = 0;
  let nextCallback = 0;
  const { commands, settledQueue } = ctx;
  ctx.deferDepth++;
  try {
    for (;;) {
      let head = 0;
      while (head < ctx.commandCount) {
        if (++waves > 100000) {
          throw new Error(
            'Koota: Deferred changes did not settle after 100000 waves. A hook is likely undoing the change it observes.'
          );
        }
        const end = ctx.commandCount;
        // The commands from here to stop are of one kind. A run may end early, and the next one
        // goes on without looking for the place again.
        let stop = head;
        while (head < end) {
          const at = head;
          head += 4;
          const entity = commands[at + 1] as Entity;
          // A spawn targets its own reservation. Later commands see the live handle or a stale id.
          if (!isEntityAllocated(ctx.entityIndex, entity)) continue;
          const apply = commands[at] as Command;
          try {
            // A review that waits moves rows after this command, so the next ones wait for it.
            if (apply.run !== undefined && ctx.pendingGraphReview === undefined) {
              if (stop <= at) {
                stop = head;
                while (stop < end && commands[stop] === apply) stop += 4;
              }
              head = apply.run(ctx, commands, at + 1, stop, 4) - 1;
            } else apply(ctx, entity, commands[at + 2], commands[at + 3]);
            if (ctx.pendingGraphReview !== undefined) reviewBetweenCommands(ctx);
          } catch (error) {
            failure ??= { error };
          }
        }
      }
      if (head !== 0) clearCommands(ctx);

      const end = ctx.settledCount;
      if (nextCallback === end) break;
      const round = ctx.settledRound;
      if (round === 100) {
        throw new Error(
          'Koota: Callbacks did not settle after 100 rounds. A callback is likely triggering itself.'
        );
      }
      // A withdrawn callback scheduled again during delivery belongs to the next round.
      ctx.settledRound = round + 1;
      while (nextCallback < end) {
        const update = takeSettledCallback(settledQueue, nextCallback++, round);
        try {
          update?.();
        } catch (error) {
          failure ??= { error };
        }
      }
    }
  } finally {
    if (ctx.commandCount !== 0) {
      clearCommands(ctx);
      discardReservedSpawns(ctx);
    }
    // A limit error can leave callbacks queued for a round that never ran.
    while (nextCallback < ctx.settledCount) {
      takeSettledCallback(settledQueue, nextCallback++, ctx.settledRound);
    }
    ctx.settledCount = 0;
    ctx.settledRound = 0;
    ctx.unsettled = false;
    ctx.deferDepth--;
  }
  if (ctx.atChange.length !== 0) {
    // Work that waits for a structural change keeps the world unsettled, so the change comes
    // through here. It runs once a row has moved since it was asked for.
    if (ctx.deferDepth === 0 && ctx.archetypes.revision !== ctx.changeMark) runChangeWork(ctx);
    else ctx.unsettled = true;
  }
  if (ctx.pendingGraphReview !== undefined && ctx.deferDepth === 0) runGraphReview(ctx);
  if (ctx.atRest.length !== 0 && ctx.deferDepth === 0) runRestWork(ctx);
  if (failure) throw failure.error;
}

/** Keep deferring writes while the command and its hooks have no rows in use. */
function reviewBetweenCommands(ctx: WorldContext) {
  ctx.scopeDepth++;
  try {
    runGraphReview(ctx);
  } finally {
    ctx.scopeDepth--;
  }
}

function runGraphReview(ctx: WorldContext) {
  const review = ctx.pendingGraphReview!;
  ctx.pendingGraphReview = undefined;
  // A world that still holds rows waits for its next change. An unrelated read must not finish
  // the move.
  if (review(ctx) === true) runAtChange(ctx, review);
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

/** The list is taken first, so work that has to run again waits for the next change. */
function runChangeWork(ctx: WorldContext) {
  const work = ctx.atChange;
  ctx.atChange = [];
  for (let i = 0; i < work.length; i++) {
    if (work[i](ctx) === true) runAtChange(ctx, work[i]);
  }
}

/** The list is taken first, so work that asks for more work starts the next list. */
function runRestWork(ctx: WorldContext) {
  const work = ctx.atRest;
  ctx.atRest = [];
  for (let i = 0; i < work.length; i++) {
    if (work[i](ctx) === true) runAtRest(ctx, work[i]);
  }
}

/** Clearing in place drops the references and keeps the store a length write would release. */
function clearCommands(ctx: WorldContext) {
  const commands = ctx.commands;
  const count = ctx.commandCount;
  for (let i = 0; i < count; i++) commands[i] = undefined;
  ctx.commandCount = 0;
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
