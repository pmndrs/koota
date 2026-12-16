import type { SparseSet } from '@koota/collections';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { isGlobalModifier, isReadModifier } from '../query/modifiers';
import { isModifier, resolveTargetQuery, sameParams } from '../query/query';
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
  instances: [],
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
  owner: null,
  declared: 0,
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
    if (typeof part !== 'function' && part.storage !== part.instance.trait[$internal].storageKey) {
      moved = true;
    }
  }
  const chained = scope !== null && scope.nodes !== null;
  const filter = scope === null ? null : scope.rowFilter;
  if (!moved && chained === binding.chained && filter === binding.filter) return;
  binding.built++;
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
  binding.iterators = scope === null ? ensureViewIterators(binding.traits, binding.projection) : null;
}

/**
 * A scope caches a binding for each distinct projection. A list binds without one. A system has
 * bindings of its own, which only a query made while it runs finds. The first binding of a scope
 * is a shared one, which is where a query run looks before anything else.
 */
export function ensureViewBinding(
  ctx: WorldContext,
  scope: ViewScope | null,
  params: QueryParameter[],
  owner: object | null = null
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
      if (binding.owner === owner && matchesViewBinding(ctx, scope, params, binding)) {
        return binding;
      }
    }
    if (owner !== null && cache.length === 0) ensureViewBinding(ctx, scope, params);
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
    iterators: null,
    epoch: storageEpoch,
    built: 0,
    ctx,
    scope,
    untracked: -1,
    chained: scope !== null && scope.nodes !== null,
    filter: scope === null ? null : scope.rowFilter,
    owner,
    declared: owner === null ? 0 : -1,
  };
  fillViewBinding(ctx, scope, params, binding);
  if (cache) cache.push(binding);
  else binding.iterators = ensureViewIterators(binding.traits, binding.projection);
  return binding;
}

/**
 * Fits a system's walk to a callback that declares another number of parameters than the walk
 * passes. A callback that declares more has the walk made again to pass that many. One whose
 * length does not count what it reads has the walk pass everything from then on.
 */
export function shapeWalk(binding: ViewBinding, callback: (...args: any[]) => unknown) {
  const declared = binding.declared;
  const length = callback.length;
  if (declared === 0 || (length !== 0 && length < declared)) return;
  binding.declared = length !== 0 && declaresPlainly(callback) ? length : 0;
  binding.iterators = null;
  binding.built++;
}

/**
 * Whether a function's length counts every argument it reads. A rest parameter, a default and
 * the arguments object all read arguments the length leaves out. Anything the scan of the
 * parameter list is unsure of counts as one of them.
 */
function declaresPlainly(callback: (...args: any[]) => unknown): boolean {
  const source = Function.prototype.toString.call(callback);
  if (source.includes('arguments') || source.includes('[native code]')) return false;
  const open = source.indexOf('(');
  const arrow = source.indexOf('=>');
  // An arrow function with one bare parameter.
  if (open === -1 || (arrow !== -1 && arrow < open)) return true;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const code = source.charCodeAt(i);
    if (code === 40 || code === 91 || code === 123) depth++;
    else if (code === 41 || code === 93 || code === 125) {
      if (--depth === 0) return true;
    }
    // A string could hide a bracket. A default or a rest parameter sits at the top of the list.
    else if (code === 34 || code === 39 || code === 96) return false;
    else if (depth === 1 && (code === 61 || (code === 46 && source.charCodeAt(i + 1) === 46))) {
      return false;
    }
  }
  return false;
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
      if (isGlobalModifier(param) || isReadModifier(param)) {
        // A Read holds terms, each a trait of the row or a Global. A bare Global is its own term.
        const read = isReadModifier(param);
        const count = read ? param.inputs.length : 1;
        for (let t = 0; t < count; t++) {
          const term = read ? param.inputs[t] : param;
          const row = typeof term === 'function';
          const trait = row ? term : term.inputs[0];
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
      if (param.type === 'not') continue;
      if (isGlobalModifier(param) || isReadModifier(param)) {
        // A Read holds terms, each a trait of the row or a Global. A bare Global is its own term.
        const read = isReadModifier(param);
        const count = read ? param.inputs.length : 1;
        for (let t = 0; t < count; t++) {
          const term = read ? param.inputs[t] : param;
          const row = typeof term === 'function';
          const trait = row ? term : term.inputs[0];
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

const projections = new WeakMap<TraitInstance, { [M in Projection['mode']]?: Projection }>();

/**
 * One interned entry per instance and mode, so bindings and iterator caches compare identity. An
 * entry is for where the trait is stored, so a trait that has moved gets a new one and nothing
 * compiled for the old storage is found under it.
 */
function internProjection(instance: TraitInstance, mode: Projection['mode']): Projection {
  let modes = projections.get(instance);
  if (modes === undefined) projections.set(instance, (modes = {}));
  const storage = instance.trait[$internal].storageKey;
  const entry = modes[mode];
  if (entry !== undefined && entry.storage === storage) return entry;
  return (modes[mode] = { instance, mode, storage } as Projection);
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
