import { tryDestroyBatch } from '../entity/destroy-batch';
import { applyDestroyEntity } from '../entity/entity';
import { isEntityAlive } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import type { WorldContext } from '../world/types';
import { takeSettledCallback } from './settled';
import type { Command } from './types';

/**
 * A defer scope holds the world's defer depth. Every structural operation opens one around its
 * work and its hooks, every callback walk opens one around its callbacks and world.defer opens
 * one around a function. Each owner is a call frame, so every scope ends. A for...of loop has no
 * such owner and opens none. While the depth is nonzero, add, remove, destroy and machine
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

/**
 * The scope of a structural change being applied, which is a command, a spawn or the log
 * draining. It is a defer scope that also marks the world as mid change, where a hook can run
 * before every query has caught up with the change. The mark is a high bit of the depth, so it
 * costs what a plain scope costs.
 */
export /* @inline */ function beginApply(ctx: WorldContext) {
  ctx.deferDepth += 0x10000;
}

export /* @inline */ function endApply(ctx: WorldContext) {
  if ((ctx.deferDepth -= 0x10000) === 0 && ctx.unsettled) settleWorld(ctx);
}

/** A structural change is part way through, so stored rows and query lists may not agree yet. */
export function isApplying(ctx: WorldContext): boolean {
  return ctx.deferDepth >= 0x10000;
}

/**
 * The outermost scope of an entry point, which has already checked that the depth is zero, so it
 * writes the depth constants instead of counting. Every entry point applies a structural change.
 */
export /* @inline */ function beginRootDefer(ctx: WorldContext) {
  ctx.deferDepth = 0x10000;
}

export /* @inline */ function endRootDefer(ctx: WorldContext) {
  ctx.deferDepth = 0;
  if (ctx.unsettled) settleWorld(ctx);
}

/** Runs a function inside a defer scope and returns its result. */
export function runDeferred<T>(ctx: WorldContext, fn: () => T): T {
  beginDefer(ctx);
  try {
    return fn();
  } finally {
    endDefer(ctx);
  }
}

/** A command holds one handle or an owned snapshot to visit in order. */
export function deferCommand(
  ctx: WorldContext,
  apply: Command,
  target: Entity | Entity[],
  a: unknown,
  b: unknown
) {
  const commands = ctx.commands;
  const count = ctx.commandCount;
  commands[count] = apply;
  commands[count + 1] = target;
  commands[count + 2] = a;
  commands[count + 3] = b;
  ctx.commandCount = count + 4;
  ctx.unsettled = true;
}

/**
 * The gate of an entry point off the hot path. Inside a scope the command joins the log. Outside
 * one it applies under a root scope, so a command always applies with the depth held.
 */
export function runCommand(
  ctx: WorldContext,
  apply: Command,
  entity: Entity,
  a: unknown,
  b: unknown
) {
  if (ctx.deferDepth !== 0) deferCommand(ctx, apply, entity, a, b);
  else {
    beginRootDefer(ctx);
    try {
      apply(ctx, entity, a, b);
    } finally {
      endRootDefer(ctx);
    }
  }
}

/**
 * Applies the log in waves. A wave is the commands queued so far and hooks append to the next
 * one, so a chain of hook driven changes costs one wave per link. Callbacks run once the log is
 * empty and their changes start the next round. The wave limit only stops a hook that undoes the
 * change it observes, where a recursive call would have overflowed the stack. Errors are recorded
 * while both queues finish, then the first error is rethrown.
 */
export function settleWorld(ctx: WorldContext) {
  let waves = 0;
  let nextCallback = 0;
  let failure: { error: unknown } | undefined;
  const { commands, settledQueue } = ctx;
  ctx.deferDepth += 0x10000;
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
        for (; head < end; head += 4) {
          const apply = commands[head] as Command;
          const target = commands[head + 1] as Entity | Entity[];
          const a = commands[head + 2];
          const b = commands[head + 3];
          const count = typeof target === 'number' ? 1 : target.length;
          // Let the first destroy schedule settled listeners in their normal order.
          const batchStart = ctx.settledCallbacks === undefined ? 0 : 1;
          for (let i = 0; i < count; i++) {
            if (
              i === batchStart &&
              typeof target !== 'number' &&
              apply === applyDestroyEntity &&
              tryDestroyBatch(ctx, target, i)
            )
              break;
            const entity = typeof target === 'number' ? target : target[i];
            if (apply !== applyDestroyEntity && !isEntityAlive(ctx.entityIndex, entity)) continue;
            try {
              apply(ctx, entity, a, b);
            } catch (error) {
              failure ??= { error };
            }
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
    if (ctx.commandCount !== 0) clearCommands(ctx);
    // A limit error can leave callbacks queued for a round that never ran.
    while (nextCallback < ctx.settledCount) {
      takeSettledCallback(settledQueue, nextCallback++, ctx.settledRound);
    }
    ctx.settledCount = 0;
    ctx.settledRound = 0;
    ctx.unsettled = false;
    ctx.deferDepth -= 0x10000;
  }
  if (failure) throw failure.error;
}

/** Clearing in place drops the references and keeps the store a length write would release. */
function clearCommands(ctx: WorldContext) {
  const commands = ctx.commands;
  const count = ctx.commandCount;
  for (let i = 0; i < count; i++) commands[i] = undefined;
  ctx.commandCount = 0;
}

/**
 * World wide operations cannot run while a defer scope may still hold commands. Unlike the
 * assertions above this is checked in every build, since a reset under a walk corrupts the walk.
 */
export function assertOutsideDefer(ctx: WorldContext, operation: string) {
  if (ctx.deferDepth !== 0) {
    throw new Error(
      `Koota: [DEFER_SCOPE] ${operation} cannot run inside a walk, a hook or world.defer. Finish the scope first.`
    );
  }
}
