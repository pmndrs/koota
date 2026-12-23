import { assertsEnabled } from '../build-flags';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { TargetTerms } from '../query/types';
import type { Trait } from '../trait/types';
import type { World, WorldContext } from '../world/types';
import type { Relation } from './types';

/**
 * The code the Vite plugin puts in place of world.query(...) and world.queryFirst(...) when one
 * term is a pair whose target is only known as the code runs. Each world finds the query of a
 * site by its target alone, so no pair is made and no other term is looked up. It is no public
 * API.
 *
 * The terms are what the code names, in order. The object that had the query method takes them
 * itself when it is no world or the target is no entity, and in a development build, where the
 * world checks its input.
 */
export function createTargetQuery(terms: TargetTerms, first: boolean, alone?: Relation<Trait>) {
  return first
    ? (world: World, target: Entity) => {
        const ctx = findContext(world, target);
        if (ctx === undefined) return world.queryFirst(...terms(target));
        return ctx.runTargetQueryFirst(ctx, terms, target, alone);
      }
    : (world: World, target: Entity) => {
        const ctx = findContext(world, target);
        if (ctx === undefined) return world.query(...terms(target));
        return ctx.runTargetQuery(ctx, terms, target);
      };
}

function findContext(world: World, target: unknown): WorldContext | undefined {
  return assertsEnabled || typeof target !== 'number' ? undefined : world[$internal];
}
