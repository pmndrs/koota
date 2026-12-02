import type { SparseSet } from '@koota/collections';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { getRemnantTrait, leavesRemnant } from '../trait/remnant';
import { getTrackingType } from '../query/modifiers';
import { createQuery, isModifier, isQuery, sameParams } from '../query/query';
import type { QueryParameter } from '../query/types';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import { storageEpoch } from '../trait/trait';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { ensureViewIterators } from './iteration';
import type { Projection, ViewBinding, ViewScope } from './types';

/** Handle-only snapshots need no world-specific stores or cached view. */
const entityBinding: ViewBinding = {
  walkBuffers: [],
  walkDepth: 0,
  params: [],
  traits: [],
  stores: [],
  written: [],
  projection: [],
  targets: [],
  layout: null,
  view: null,
  iterators: null,
  epoch: 0,
  built: 0,
  ctx: null,
  scope: null,
  untracked: -1,
  chained: false,
  filter: null,
};

/**
 * Brings a binding up to the current storage of its traits and of the terms it is walked by. A
 * binding none of whose traits moved, walked by the same test of marks, keeps what it compiled.
 */
export function refreshViewBinding(binding: ViewBinding) {
  binding.epoch = storageEpoch;
  const { ctx, scope, instances, stores } = binding;
  if (ctx === null) return;
  let moved = false;
  for (let i = 0; i < instances.length; i++) if (instances[i].store !== stores[i]) moved = true;
  const chained = scope !== null && scope.nodes !== null;
  const filter = scope === null ? null : scope.rowFilter;
  if (!moved && chained === binding.chained && filter === binding.filter) return;
  binding.built = storageEpoch;
  binding.layout = null;
  if (moved) {
    binding.traits.length = 0;
    instances.length = 0;
    stores.length = 0;
    binding.projection.length = 0;
    binding.targets.length = 0;
    fillViewBinding(ctx, scope, binding.params, binding);
  }
  binding.untracked = -1;
  binding.chained = chained;
  binding.filter = filter;
  binding.iterators = scope === null ? ensureViewIterators(binding.traits, binding.projection) : null;
}

/** A scope caches a binding for each distinct projection. A list binds without one. */
export function ensureViewBinding(
  ctx: WorldContext,
  scope: ViewScope | null,
  params: QueryParameter[]
): ViewBinding {
  if (
    scope === null &&
    (params.length === 0 ||
      (params.length === 1 &&
        (isIdentifierPair(params[0]) ||
          (isRelationPair(params[0]) && typeof params[0].target === 'number'))))
  ) {
    return entityBinding;
  }
  const cache = scope?.viewBindings;
  if (cache) {
    for (let i = 0; i < cache.length; i++) {
      const binding = cache[i];
      if (matchesViewBinding(ctx, scope, params, binding)) return binding;
    }
  }
  const binding: ViewBinding = {
    walkBuffers: [],
    walkDepth: 0,
    params,
    traits: [],
    stores: [],
    written: [],
    projection: [],
    targets: [],
    layout: null,
    view: null,
    iterators: null,
    epoch: storageEpoch,
    built: storageEpoch,
    ctx,
    scope,
    untracked: -1,
    chained: scope !== null && scope.nodes !== null,
    filter: scope === null ? null : scope.rowFilter,
  };
  fillViewBinding(ctx, scope, params, binding);
  if (cache) cache.push(binding);
  else binding.iterators = ensureViewIterators(binding.traits, binding.projection);
  return binding;
}

/** Different parameter lists can supply the same callback arguments in the same order. */
export function matchesViewBinding(
  ctx: WorldContext,
  scope: ViewScope | null,
  params: QueryParameter[],
  binding: ViewBinding
): boolean {
  if (sameParams(binding.params, params)) return true;
  const { stores, projection, targets } = binding;
  let index = 0;
  let argument = 0;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (isIdentifierPair(param) || isIdentifier(param)) continue;
    if (isRelationPair(param)) {
      if (typeof param.target === 'number') continue;
      if (!matchesPairProjection(ctx, scope, param, projection[argument], targets[argument])) {
        return false;
      }
      argument++;
      continue;
    }
    if (isModifier(param)) {
      if (param.type === 'not') continue;
      const removed = getTrackingType(param) === 'remove';
      for (let j = 0; j < param.traits.length; j++) {
        let trait = param.traits[j];
        if (trait[$internal].type === 'tag' || trait[$internal].relation) continue;
        if (removed && leavesRemnant(trait)) trait = getRemnantTrait(trait);
        if (
          projection[argument++] !== trait ||
          getTraitInstance(ctx.traitInstances, trait)?.store !== stores[index]
        )
          return false;
        index++;
      }
    } else {
      const trait = param as Trait;
      if (trait[$internal].type === 'tag') continue;
      if (
        projection[argument++] !== trait ||
        getTraitInstance(ctx.traitInstances, trait)?.store !== stores[index]
      )
        return false;
      index++;
    }
  }
  return argument === projection.length;
}

/** Collects the stored traits of a parameter list in order, registering any that are new. */
function fillViewBinding(
  ctx: WorldContext,
  scope: ViewScope | null,
  params: QueryParameter[],
  binding: ViewBinding
) {
  const { traits, stores, written, projection, targets } = binding;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (isIdentifierPair(param) || isIdentifier(param)) continue;
    if (isRelationPair(param)) {
      if (typeof param.target === 'number') continue;
      bindPairProjection(ctx, scope, param, binding);
      continue;
    }
    if (isModifier(param)) {
      if (param.type === 'not') continue;
      // A Removed term hands the value the entity lost, which its remnant holds.
      const removed = getTrackingType(param) === 'remove';
      for (let j = 0; j < param.traits.length; j++) {
        let trait = param.traits[j];
        if (trait[$internal].type === 'tag' || trait[$internal].relation) continue;
        if (removed && leavesRemnant(trait)) trait = getRemnantTrait(trait);
        traits.push(trait);
        projection.push(trait);
        targets.push(undefined);
        const instance = ensureTraitInstance(ctx, trait);
        written.push(instance);
        stores.push(instance.store);
      }
    } else {
      const trait = param as Trait;
      if (trait[$internal].type === 'tag') continue;
      traits.push(trait);
      projection.push(trait);
      targets.push(undefined);
      const instance = ensureTraitInstance(ctx, trait);
      written.push(instance);
      stores.push(instance.store);
    }
  }
}

/** Registers relation storage and resolves its target query once when a binding is created. */
function bindPairProjection(
  ctx: WorldContext,
  scope: ViewScope | null,
  pair: RelationPair,
  binding: ViewBinding
) {
  const instance = ensureTraitInstance(ctx, pair.relation[$internal].trait);
  const exclusive = pair.relation[$internal].exclusive;
  const matches =
    !exclusive && pair.targetQuery !== undefined ? findTargetMatches(scope, pair) : undefined;
  binding.projection.push(internProjection(instance, matches === undefined ? 'slot' : 'filter'));
  binding.targets.push(matches);
}

const projections = new WeakMap<TraitInstance, { [M in Projection['mode']]?: Projection }>();

/** One interned entry per instance and mode, so bindings and iterator caches compare identity. */
function internProjection<M extends Projection['mode']>(
  instance: TraitInstance,
  mode: M
): Extract<Projection, { mode: M }> {
  let modes = projections.get(instance);
  if (modes === undefined) projections.set(instance, (modes = {}));
  return (modes[mode] ??= { instance, mode } as Projection) as Extract<Projection, { mode: M }>;
}

/** A pair matches a stored projection by relation instance, read mode and target query match set. */
function matchesPairProjection(
  ctx: WorldContext,
  scope: ViewScope | null,
  pair: RelationPair,
  entry: Trait | Projection | undefined,
  target: SparseSet | undefined
): boolean {
  if (entry === undefined || typeof entry === 'function') return false;
  const instance = getTraitInstance(ctx.traitInstances, pair.relation[$internal].trait);
  if (instance !== entry.instance) return false;
  const exclusive = pair.relation[$internal].exclusive;
  const matches =
    !exclusive && pair.targetQuery !== undefined ? findTargetMatches(scope, pair) : undefined;
  return entry.mode === (matches === undefined ? 'slot' : 'filter') && matches === target;
}

/**
 * The match set of the scope's own filter for this pair, kept current by the target query.
 * Target queries are compared by identity or entry by entry first, and hashed only when
 * that fails, so a cached binding lookup does not pay for a hash.
 */
function findTargetMatches(scope: ViewScope | null, pair: RelationPair): SparseSet | undefined {
  const pairs = scope?.filters?.pairs;
  if (pairs === undefined) return undefined;
  const targetQuery = pair.targetQuery!;
  for (let i = 0; i < pairs.length; i++) {
    const filter = pairs[i];
    if (filter.relation !== pair.relation || filter.targetQuery === undefined) continue;
    if (sameParams(filter.targetQuery, targetQuery)) return filter.targetQueryMatches;
  }
  const definition = resolveTargetQuery(targetQuery);
  for (let i = 0; i < pairs.length; i++) {
    const filter = pairs[i];
    if (filter.relation === pair.relation && filter.resolvedTargetQuery === definition) {
      return filter.targetQueryMatches;
    }
  }
  return undefined;
}
