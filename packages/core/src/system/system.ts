import { $internal } from '../internal';
import type { WorldContext } from '../world/types';
import type { System, SystemScope } from './types';

/**
 * Gives queries on this world their own views for the synchronous part of each call.
 *
 * The world also counts the rounds of the app's schedule. A system joins the schedule of a world
 * when it first changes rows there. From then on each of its calls is a step of the schedule,
 * whether it changes rows or not, and so is each walk that may write. A round ends when a step
 * comes round again. A system or a walk that only reads is no step, so it never ends one.
 *
 * The function runs with the receiver of the call, so system also decorates a method.
 */
export function system<A extends unknown[], R>(run: System<A, R>): System<A, R> {
  return bindSystem({ run });
}

/** The callback can change independently of the scope kept by cached views. */
export function bindSystem<A extends unknown[], R>(work: {
  run: System<A, R>;
  walks?: SystemScope['walks'];
}): System<A, R> {
  const id = systemCount++;
  const scope = { id, walks: work.walks } as SystemScope;
  const system: System<A, R> = function (this: unknown, world, ...args) {
    const ctx = world[$internal];
    const outer = ctx.system;
    const revision = ctx.archetypes.revision;
    // A watcher that leaves while the system runs still hears of its end.
    const watcher = ctx.systemWatcher;
    ctx.system = scope;
    try {
      if (watcher !== null) watcher.start(system);
      const run = work.run;
      return run.call(this, world, ...args);
    } finally {
      ctx.system = outer;
      if (outer === null) {
        // The world keeps the round each system of its schedule last ran in, by the system's id.
        const rounds = ctx.systemRounds;
        const last = id < rounds.length ? rounds[id] : -1;
        if (last !== -1) {
          // One store of the round for each case. V8 compiles this to less than an increment
          // followed by a read of it.
          if (last === ctx.round) rounds[id] = ++ctx.round;
          else rounds[id] = ctx.round;
        } else if (ctx.archetypes.revision !== revision) {
          joinSchedule(ctx, id);
        }
      }
      if (watcher !== null) watcher.end();
    }
  };
  return system;
}

let systemCount = 0;

/** Kept out of line, since a system joins once. The list stays packed so its reads stay fast. */
function joinSchedule(ctx: WorldContext, id: number) {
  const rounds = ctx.systemRounds;
  for (let i = rounds.length; i <= id; i++) rounds[i] = -1;
  rounds[id] = ctx.round;
}
