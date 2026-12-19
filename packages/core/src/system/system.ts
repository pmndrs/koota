import { $internal } from '../internal';
import type { System, SystemScope } from './types';

/** Gives queries on this world their own views for the synchronous part of each call. */
export function system<A extends unknown[], R>(run: System<A, R>): System<A, R> {
  const scope = {} as SystemScope;
  return (world, ...args) => {
    const ctx = world[$internal];
    const outer = ctx.system;
    ctx.system = scope;
    try {
      return run(world, ...args);
    } finally {
      ctx.system = outer;
    }
  };
}
