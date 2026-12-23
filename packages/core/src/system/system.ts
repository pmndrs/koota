import { $internal } from '../internal';
import type { System, SystemScope } from './types';

/**
 * Gives queries on this world their own views for the synchronous part of each call.
 *
 * The world also counts the rounds of the app's schedule from its systems. A round ends when a
 * system that changed rows in it changes rows again. A system that only reads never ends one.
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
  return (world, ...args) => {
    const ctx = world[$internal];
    const outer = ctx.system;
    const revision = ctx.archetypes.revision;
    ctx.system = scope;
    try {
      const run = work.run;
      return run(world, ...args);
    } finally {
      ctx.system = outer;
      if (outer === null && ctx.archetypes.revision !== revision) {
        // The world keeps the round each system last changed rows in, by the system's id.
        const rounds = ctx.systemRounds;
        if (id >= rounds.length) growRounds(rounds, id);
        if (rounds[id] === ctx.round) ctx.round++;
        rounds[id] = ctx.round;
      }
    }
  };
}

let systemCount = 0;

function growRounds(rounds: number[], id: number) {
  for (let i = rounds.length; i <= id; i++) rounds[i] = -1;
}
