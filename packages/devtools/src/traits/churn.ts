import { $internal, type Trait, type World } from '@koota/core';
import {
  type ChurnSign,
  countSmallTables,
  readRemovals,
  readTagSplits,
} from '@koota/core/src/trait/churn';
import { isMovable } from '@koota/core/src/trait/trait';
import { compareTraitNames } from './trait-info';

export interface Churn {
  trait: Trait;
  removals: ChurnSign;
  /** The small tables that a tag splits entities into. Other traits are not moved for that. */
  smallTables?: ChurnSign;
  /** The strongest of the signs, from 0 to 1. Each can move the trait by itself. */
  level: number;
  /** A query takes whole tables of the trait, so it stays in them. */
  isKept: boolean;
}

/** How much the traits churn that koota would move out of the tables for it, the most first. */
export function readChurn(world: World): Churn[] {
  const ctx = world[$internal];
  const splits = readTagSplits(ctx.archetypes.nodes);

  return [...world.traits]
    .map((trait) => ctx.traitInstances[trait.id]!)
    .filter(({ splits, context }) => splits && isMovable(context))
    .map((instance) => {
      const removals = readRemovals(ctx, instance);
      const isTag = instance.context.type === 'tag';
      const smallTables = isTag ? (splits.get(instance) ?? countSmallTables(0, 0)) : undefined;
      const levels = [removals, smallTables].map((sign) => (sign ? sign.count / sign.limit : 0));
      return {
        trait: instance.trait,
        removals,
        smallTables,
        level: Math.min(1, Math.max(...levels)),
        isKept: ctx.holdsInTables(ctx, instance),
      };
    })
    .sort((a, b) => b.level - a.level || compareTraitNames(a.trait, b.trait));
}
