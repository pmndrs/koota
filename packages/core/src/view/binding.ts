import type { SparseSet } from '@koota/collections';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { isGlobalModifier, isReadModifier } from '../query/modifiers';
import {
  forbiddenWorldTraits,
  isModifier,
  isSelectionModifier,
  ownParameters,
  resolveTargetQuery,
  sameParams,
} from '../query/query';
import type { QueryParameter, TableRow } from '../query/types';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import type { SystemScope } from '../system/types';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import { storageEpoch } from '../trait/trait';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { EntityView } from './entity-view';
import type { Projection, TraitProjection, ViewBinding, ViewScope } from './types';

/** Handle-only snapshots need no world-specific stores or cached view. */
export const entityBinding: ViewBinding = {
  walkBuffers: [],
  walkDepth: 0,
  params: [],
  traits: [],
  instances: [],
  stores: [],
  written: [],
  projection: [],
  targets: [],
  layout: null,
  view: null,
  targetViews: null,
  iterators: null,
  epoch: 0,
  built: 0,
  ctx: null,
  scope: null,
  untracked: -1,
  round: -1,
  chained: false,
  filter: null,
  system: null,
  own: false,
};

/**
 * Brings a binding up to the current storage of its traits and of the terms it is walked by. A
 * binding none of whose traits moved, walked by the same test of marks, keeps what it compiled.
 */
export function refreshViewBinding(binding: ViewBinding) {
  binding.epoch = storageEpoch;
  const { ctx, scope, instances, stores, projection } = binding;
  if (ctx === null) return;
  let moved = false;
  for (let i = 0; i < instances.length; i++) if (instances[i].store !== stores[i]) moved = true;
  // A world trait is none of the walked traits, so its entry says where it was stored.
  for (let i = 0; i < projection.length; i++) {
    const part = projection[i];
    if (!('instance' in part)) continue;
    if (part.storage !== part.instance.context.storageKey) moved = true;
  }
  const chained = scope !== null && scope.nodes !== null;
  const filter = scope === null ? null : scope.rowFilter;
  if (!moved && chained === binding.chained && filter === binding.filter) return;
  binding.built = storageEpoch;
  binding.layout = null;
  if (moved) {
    binding.traits.length = 0;
    instances.length = 0;
    stores.length = 0;
    binding.written.length = 0;
    projection.length = 0;
    binding.targets.length = 0;
    fillViewBinding(ctx, scope, binding.params, binding);
  }
  binding.untracked = -1;
  binding.chained = chained;
  binding.filter = filter;
  binding.iterators = null;
}

/**
 * Repeated queries hand over the same parameter list, and so do selections with a list of their
 * own. Check its identity before comparing projections.
 */
export function bindKeptParameters(
  ctx: WorldContext,
  scope: ViewScope,
  params: QueryParameter[],
  system: SystemScope | null
): ViewBinding {
  const cache = scope.viewBindings;
  for (let i = 0; i < cache.length; i++) {
    const binding = cache[i];
    if (binding.system === system && binding.params === params) return binding;
  }
  return ensureViewBinding(ctx, scope, params, system, ownParameters.has(params));
}

/** A selection inherits its source's scope, even when another system makes the selection. */
export function selectViewBinding(view: EntityView, params: QueryParameter[]): ViewBinding {
  const { scope, system } = view.binding;
  return ensureViewBinding(view.ctx, scope, params, system, false);
}

/** A query caches one binding per system and projection. An ordered relation owns its list. */
function ensureViewBinding(
  ctx: WorldContext,
  scope: ViewScope | null,
  params: QueryParameter[],
  system: SystemScope | null,
  own: boolean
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
      if (binding.system !== system || binding.own !== own) continue;
      // A list that belongs to one place in the code shares its binding with no other list. It
      // only takes over the binding of a list that went with the code of a replaced system.
      if (own && ownParameters.has(binding.params)) continue;
      if (!matchesViewBinding(ctx, scope, params, binding)) continue;
      if (own) {
        binding.params = params;
        system?.walks?.add(binding);
      }
      return binding;
    }
  }
  const binding: ViewBinding = {
    walkBuffers: [],
    walkDepth: 0,
    params,
    traits: [],
    instances: [],
    stores: [],
    written: [],
    projection: [],
    targets: [],
    layout: null,
    view: null,
    targetViews: null,
    iterators: null,
    epoch: storageEpoch,
    built: storageEpoch,
    ctx,
    scope,
    untracked: -1,
    round: -1,
    chained: scope !== null && scope.nodes !== null,
    filter: scope === null ? null : scope.rowFilter,
    system,
    own,
  };
  fillViewBinding(ctx, scope, params, binding);
  if (cache) cache.push(binding);
  if (own) system?.walks?.add(binding);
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
      if (param.type === 'not') {
        const absent = forbiddenWorldTraits(param);
        for (let t = 0; t < absent.length; t++) {
          const instance = getTraitInstance(ctx.traitInstances, absent[t]);
          if (
            instance === undefined ||
            projection[argument++] !== internProjection(instance, 'globalAbsent')
          )
            return false;
        }
        continue;
      }
      if (isSelectionModifier(param)) {
        if (projection[argument++] !== param) return false;
        continue;
      }
      if (isGlobalModifier(param) || isReadModifier(param)) {
        // A Read holds traits of the row and Globals of one trait. A bare Global holds its traits.
        const read = isReadModifier(param);
        for (let t = 0; t < param.inputs.length; t++) {
          const term = param.inputs[t];
          const row = read && typeof term === 'function';
          const trait = typeof term === 'function' ? term : term.inputs[0];
          if (row && trait[$internal].type === 'tag') continue;
          const instance = getTraitInstance(ctx.traitInstances, trait);
          const mode = row ? 'read' : read ? 'globalRead' : 'global';
          if (instance === undefined || projection[argument++] !== internProjection(instance, mode))
            return false;
          if (row) index++;
        }
        continue;
      }
      for (let j = 0; j < param.traits.length; j++) {
        const trait = param.traits[j];
        if (trait[$internal].type === 'tag' || trait[$internal].relation) continue;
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
  const { traits, instances, stores, written, projection, targets } = binding;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (isIdentifierPair(param) || isIdentifier(param)) continue;
    if (isRelationPair(param)) {
      if (typeof param.target === 'number') continue;
      bindPairProjection(ctx, scope, param, binding);
      continue;
    }
    if (isModifier(param)) {
      if (param.type === 'not') {
        const absent = forbiddenWorldTraits(param);
        for (let t = 0; t < absent.length; t++) {
          projection.push(internProjection(ensureTraitInstance(ctx, absent[t]), 'globalAbsent'));
          targets.push(undefined);
        }
        continue;
      }
      if (isSelectionModifier(param)) {
        projection.push(param);
        targets.push(undefined);
        continue;
      }
      if (isGlobalModifier(param) || isReadModifier(param)) {
        // A Read holds traits of the row and Globals of one trait. A bare Global holds its traits.
        const read = isReadModifier(param);
        for (let t = 0; t < param.inputs.length; t++) {
          const term = param.inputs[t];
          const row = read && typeof term === 'function';
          const trait = typeof term === 'function' ? term : term.inputs[0];
          if (row && trait[$internal].type === 'tag') continue;
          const instance = ensureTraitInstance(ctx, trait);
          // A read trait is walked with the row but is none of the traits a walk may write. A
          // world trait is required of the world and is none of the walked traits.
          if (row) {
            traits.push(trait);
            instances.push(instance);
            stores.push(instance.store);
          }
          projection.push(internProjection(instance, row ? 'read' : read ? 'globalRead' : 'global'));
          targets.push(undefined);
        }
        continue;
      }
      for (let j = 0; j < param.traits.length; j++) {
        const trait = param.traits[j];
        if (trait[$internal].type === 'tag' || trait[$internal].relation) continue;
        traits.push(trait);
        projection.push(trait);
        targets.push(undefined);
        const instance = ensureTraitInstance(ctx, trait);
        instances.push(instance);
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
      instances.push(instance);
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
  // A walk bound before the first pair must see pages added later.
  instance.relationTargets ??= [];
  const exclusive = pair.relation[$internal].exclusive;
  const matches =
    !exclusive && pair.targetQuery !== undefined ? findTargetMatches(scope, pair) : undefined;
  binding.projection.push(internProjection(instance, matches === undefined ? 'slot' : 'filter'));
  binding.targets.push(matches);
}

/** Whether an entry concerns a trait of the world, for its value or for its absence. */
export function isWorldProjection(part: Trait | Projection): part is TraitProjection {
  if (typeof part === 'function') return false;
  const { type } = part;
  return type === 'global' || type === 'globalRead' || type === 'globalAbsent';
}

const projections = new WeakMap<
  TraitInstance,
  { [M in TraitProjection['type']]?: TraitProjection }
>();

/**
 * One interned entry per instance and mode, so bindings and iterator caches compare identity. An
 * entry is for where the trait is stored, so a trait that has moved gets a new one and nothing
 * compiled for the old storage is found under it.
 */
function internProjection(instance: TraitInstance, mode: TraitProjection['type']): TraitProjection {
  let modes = projections.get(instance);
  if (modes === undefined) projections.set(instance, (modes = {}));
  const storage = instance.context.storageKey;
  const entry = modes[mode];
  if (entry !== undefined && entry.storage === storage) return entry;
  return (modes[mode] = { instance, type: mode, storage } as TraitProjection);
}

/**
 * The row a walk or a lookup hands over for the Row term. Each keeps one and writes it for every
 * entity. The index comes second, since a store to an object's first field has V8 read the
 * length of every array in the loop again.
 */
export function createRow(): TableRow {
  return { table: undefined!, index: 0 };
}

/** A pair matches a stored projection by relation instance, read mode and target query match set. */
function matchesPairProjection(
  ctx: WorldContext,
  scope: ViewScope | null,
  pair: RelationPair,
  entry: Trait | Projection | undefined,
  target: SparseSet | undefined
): boolean {
  if (entry === undefined || !('instance' in entry)) return false;
  const instance = getTraitInstance(ctx.traitInstances, pair.relation[$internal].trait);
  if (instance !== entry.instance) return false;
  const exclusive = pair.relation[$internal].exclusive;
  const matches =
    !exclusive && pair.targetQuery !== undefined ? findTargetMatches(scope, pair) : undefined;
  return entry.type === (matches === undefined ? 'slot' : 'filter') && matches === target;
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
