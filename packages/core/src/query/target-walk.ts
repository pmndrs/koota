import type { EntityRows } from '../archetype/entity-rows';
import { beginDefer, endDefer } from '../command/buffer';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { RelationSources } from '../relation/types';
import { resolution } from '../resolution';
import type { SystemScope } from '../system/types';
import { getTraitInstance } from '../trait/registry';
import type { Trait } from '../trait/types';
import { bindKeptParameters } from '../view/binding';
import { bumpVersions, stepRound } from '../view/iteration';
import type { ViewBinding } from '../view/types';
import type { World, WorldContext } from '../world/types';
import { rememberTargetQuery } from './registry';
import { ensureMembers, readTargetSources } from './target-sources';
import type { TargetShape, TargetTerms } from './types';
import { ensureTargetView, findTargetQuery } from './view';

/**
 * What a loop over the sources of a target reads. A source passes when passes holds a 1 at the
 * id of its archetype, and each column is a list by that id.
 */
export type TargetWalk = {
  ctx: WorldContext;
  shape: TargetShape;
  binding: ViewBinding;
  rows: EntityRows;
  passes: Uint8Array;
  columns: unknown[][];
  /** The sources of the target given last. A loop takes them before its body can ask again. */
  sources: RelationSources;
};

/**
 * Starts a walk over the sources of a target that the Vite plugin wrote as a loop. A walk holds
 * structural changes back, so what the query resolved to stands until endTargetWalk, and the next
 * walk uses it again while the resolution, the world and the system are the same.
 *
 * Undefined says the loop cannot stand in for the walk, which then runs as it is written. That
 * is so when a trait is stored by entity id, when somebody observes one the walk writes and
 * while an entity is dying. It is no public API.
 */
export function createTargetWalk(terms: TargetTerms, ...columns: [trait: Trait, field: string][]) {
  let walk: TargetWalk | undefined;
  let at = -1;
  let ctx: WorldContext | undefined;
  let system: SystemScope | null = null;
  return (world: World, target: Entity): TargetWalk | undefined => {
    const current = world[$internal];
    if (current === undefined || typeof target !== 'number') return undefined;
    if (at !== resolution || ctx !== current || system !== current.system) {
      walk = resolveTargetWalk(current, terms, target, columns);
      ctx = current;
      system = current.system;
      at = resolution;
    }
    if (walk === undefined || current.archetypes.leaving !== undefined) return undefined;
    walk.sources = readTargetSources(current, walk.shape, target);
    beginDefer(current);
    return walk;
  };
}

/** Makes a new walk each time, since a loop may still be running on the last one. */
function resolveTargetWalk(
  ctx: WorldContext,
  terms: TargetTerms,
  target: Entity,
  columns: [trait: Trait, field: string][]
): TargetWalk | undefined {
  const { shape, params } =
    findTargetQuery(ctx, terms, target) ?? rememberTargetQuery(ctx, terms, target);
  if (shape === null) return undefined;
  ensureMembers(ctx, shape);
  const binding = bindKeptParameters(ctx, shape, params!, ctx.system);
  if (!shape.byArchetype || binding.written.some((instance) => instance.watched)) return undefined;
  return {
    ctx,
    shape,
    binding,
    rows: ctx.archetypes.rows,
    passes: shape.members,
    // Every trait of a shape read by archetype is in tables.
    columns: columns.map(([trait, field]) => {
      const { store } = getTraitInstance(ctx.traitInstances, trait)!;
      return (store as Record<string, unknown[]>)[field];
    }),
    sources: readTargetSources(ctx, shape, target),
  };
}

/** Ends a walk as each ends one. The loop hands back the sources it went over. */
export function endTargetWalk({ ctx, shape, binding }: TargetWalk, sources: RelationSources) {
  if (binding.written.length !== 0 && sources.length !== 0) {
    bumpVersions(binding.written);
    if (ctx.deferDepth === 1) stepRound(ctx, ensureTargetView(ctx, shape, binding, sources.target!));
  }
  endDefer(ctx);
}
