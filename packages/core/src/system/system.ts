import { runChangeWorkEarly } from '../command/buffer';
import { $internal } from '../internal';
import type { World } from '../world/types';
import type { System } from './types';

/**
 * Creates a system from a function of the world. While it runs, each query it makes resolves to a
 * view that belongs to the system alone, so its walks share their compiled code with no other
 * caller and pass a callback only the arguments it declares. A system called inside another keeps
 * views of its own.
 *
 * The end of the outermost system is a point where the world may move rows on its own account,
 * such as a trait that changes storage. Tables handed out inside a system are good until then.
 */
export function system<A extends unknown[], R>(run: (world: World, ...args: A) => R): System<A, R> {
  return function scoped(world: World, ...args: A): R {
    const ctx = world[$internal];
    const outer = ctx.system;
    // The function is its own scope in every world. The views are kept by the world's queries.
    ctx.system = scoped;
    let result: R;
    try {
      result = run(world, ...args);
    } finally {
      ctx.system = outer;
    }
    if (outer === null && ctx.atChange.length !== 0) runChangeWorkEarly(ctx);
    return result;
  };
}
