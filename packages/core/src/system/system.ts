import { $internal } from '../internal';
import type { WorldContext } from '../world/types';
import type { System, SystemScope } from './types';

/**
 * Gives queries on this world their own views for the synchronous part of each call.
 *
 * The world also counts the rounds of the app's schedule from its systems. A round ends when a
 * system that changed rows in it changes rows again. A system that only reads never ends one.
 */
export function system<A extends unknown[], R>(run: System<A, R>): System<A, R> {
  const scope = {} as SystemScope;
  return (world, ...args) => {
    const ctx = world[$internal];
    const outer = ctx.system;
    const revision = ctx.archetypes.revision;
    ctx.system = scope;
    try {
      return run(world, ...args);
    } finally {
      ctx.system = outer;
      if (outer === null && ctx.archetypes.revision !== revision) endRound(ctx, scope);
    }
  };
}

/** Notes a system that changed rows, and ends the round when it had already done so in it. */
function endRound(ctx: WorldContext, scope: SystemScope) {
  const systems = ctx.roundSystems;
  const size = systems.size;
  if (systems.add(scope).size !== size) return;
  systems.clear();
  systems.add(scope);
  ctx.round++;
}
