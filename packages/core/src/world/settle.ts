import { runAtChange, runAtRest } from '../command/buffer';
import {
  ADD_ONE,
  ADD_PAIR,
  ATTACH_TRAIT,
  DESTROY_ENTITY,
  DETACH_TRAIT,
  REMOVE_ONE,
  REMOVE_PAIR,
  SPAWN_MANY,
  SPAWN_ONE,
  type CommandOp,
} from '../command/ops';
import type { Command } from '../command/types';
import { applyDestroyEntity, discardReservedSpawns } from '../entity/destroy';
import { isEntityAllocated } from '../entity/entity-index';
import { applySpawnMany, applySpawnOne } from '../entity/spawn';
import type { Entity } from '../entity/types';
import { applyAddPair, applyRemovePair } from '../relation/pair-ops';
import { applyAddOne, applyAttachTrait } from '../trait/add';
import { applyDetachTrait, applyRemoveOne } from '../trait/remove';
import type { WorldContext } from './types';

/**
 * Applies one command of the log. A single change is named by its op and applied by a call of
 * its own, so V8 sees one function at each call and can inline it. Any other command is the
 * function that applies it.
 */
/* @inline */ function applyCommand(
  ctx: WorldContext,
  command: Command | CommandOp,
  entity: Entity,
  a: any,
  b: any
) {
  switch (command) {
    case ATTACH_TRAIT:
      applyAttachTrait(ctx, entity, a);
      break;
    case ADD_ONE:
      applyAddOne(ctx, entity, a);
      break;
    case DETACH_TRAIT:
      applyDetachTrait(ctx, entity, a);
      break;
    case REMOVE_ONE:
      applyRemoveOne(ctx, entity, a);
      break;
    case ADD_PAIR:
      applyAddPair(ctx, entity, a, b);
      break;
    case REMOVE_PAIR:
      applyRemovePair(ctx, entity, a, b);
      break;
    case SPAWN_ONE:
      applySpawnOne(ctx, entity, a);
      break;
    case SPAWN_MANY:
      applySpawnMany(ctx, entity, a);
      break;
    case DESTROY_ENTITY:
      applyDestroyEntity(ctx, entity);
      break;
    default:
      command(ctx, entity, a, b);
  }
}

/**
 * Settles the world when its outermost scope ends. Every domain logs its changes with the command
 * domain and applies its own. The world is where they meet, so the log is applied here.
 *
 * Applies the log in waves. A wave is the commands queued so far and hooks append to the next
 * one, so a chain of hook driven changes costs one wave per link. Callbacks run once the log is
 * empty and their changes start the next round. The wave limit only stops a hook that undoes the
 * change it observes, where a recursive call would have overflowed the stack. Errors are recorded
 * while both queues finish, then the first error is rethrown.
 */
export function settleWorld(ctx: WorldContext, failure?: { error: unknown }) {
  let waves = 0;
  let rounds = 0;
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
        for (; head < end; head += 4) {
          const entity = commands[head + 1] as Entity;
          // The log lets go of what a command was given as the command is taken.
          const a = commands[head + 2];
          const b = commands[head + 3];
          commands[head + 2] = undefined;
          commands[head + 3] = undefined;
          // A spawn targets its own reservation. Later commands see the live handle or a stale id.
          if (!isEntityAllocated(ctx.entityIndex, entity)) continue;
          try {
            applyCommand(ctx, commands[head] as Command | CommandOp, entity, a, b);
            if (ctx.pendingGraphReview !== undefined) reviewBetweenCommands(ctx);
          } catch (error) {
            failure ??= { error };
          }
        }
      }
      ctx.commandCount = 0;

      const end = ctx.settledCount;
      if (nextCallback === end) break;
      if (rounds++ === 100) {
        throw new Error(
          'Koota: Callbacks did not settle after 100 rounds. A callback is likely triggering itself.'
        );
      }
      // A callback that is called again once it has run joins the next round.
      while (nextCallback < end) {
        const callback = settledQueue[nextCallback]!;
        // Its slot empties first, so the queue lists only the callbacks that are still to run.
        settledQueue[nextCallback++] = undefined;
        try {
          callback(ctx);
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
    // A limit error can leave callbacks queued for a round that never ran. A new pass forgets them.
    if (nextCallback < ctx.settledCount) {
      settledQueue.fill(undefined, nextCallback, ctx.settledCount);
      ctx.settledPass++;
    }
    ctx.settledCount = 0;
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

/**
 * Empties a log that did not finish. Clearing in place keeps the store a length write would
 * release.
 */
function clearCommands(ctx: WorldContext) {
  const commands = ctx.commands;
  const count = ctx.commandCount;
  for (let i = 0; i < count; i++) commands[i] = undefined;
  ctx.commandCount = 0;
}
