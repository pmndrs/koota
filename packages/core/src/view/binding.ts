import type { SparseSet } from '@koota/collections';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { isGlobalModifier, isReadModifier } from '../query/modifiers';
import { isModifier, isSelectionModifier, resolveTargetQuery, sameParams } from '../query/query';
import type { QueryParameter, ReadTerm, TableRow } from '../query/types';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { isTraitField } from '../trait/field';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import { storageEpoch } from '../trait/trait';
import type { Trait, TraitField, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { Projection, TraitProjection, ViewBinding, ViewScope } from './types';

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
  fields: null,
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
  const { ctx, scope, instances, stores, projection } = binding;
  if (ctx === null) return;
  let moved = false;
  for (let i = 0; i < instances.length; i++) if (instances[i].store !== stores[i]) moved = true;
  // A world trait is none of the walked traits, so its entry says where it was stored.
  for (let i = 0; i < projection.length; i++) {
    const part = projection[i];
    if (!('instance' in part)) continue;
    if (part.storage !== part.instance.trait[$internal].storageKey) moved = true;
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
    binding.fields = null;
    binding.targets.length = 0;
    fillViewBinding(ctx, scope, binding.params, binding);
  }
  binding.untracked = -1;
  binding.chained = chained;
  binding.filter = filter;
  binding.iterators = null;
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
    instances: [],
    stores: [],
    written: [],
    projection: [],
    fields: null,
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
    if (isModifier(param) || isTraitField(param)) {
      if (param.type === 'not') continue;
      if (isSelectionModifier(param)) {
        if (projection[argument++] !== param) return false;
        continue;
      }
      const read = isReadModifier(param);
      if (read || isTraitField(param) || isGlobalModifier(param)) {
        const count = read ? param.inputs.length : 1;
        for (let t = 0; t < count; t++) {
          const term = read ? param.inputs[t] : param;
          const part = projectTerm(ctx, term, read, false);
          if (part === null) continue;
          if (part === undefined || projection[argument++] !== part) return false;
          if (part.type === 'read') index++;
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
    if (isModifier(param) || isTraitField(param)) {
      if (param.type === 'not') continue;
      if (isSelectionModifier(param)) {
        projection.push(param);
        targets.push(undefined);
        continue;
      }
      const read = isReadModifier(param);
      if (read || isTraitField(param) || isGlobalModifier(param)) {
        const count = read ? param.inputs.length : 1;
        for (let t = 0; t < count; t++) {
          const term = read ? param.inputs[t] : param;
          const part = projectTerm(ctx, term, read, true);
          if (!part) continue;
          if (part.type === 'read') {
            if (part.field) (binding.fields ??= [])[traits.length] = part.field;
            traits.push(part.instance.trait);
            instances.push(part.instance);
            stores.push(part.instance.store);
          }
          projection.push(part);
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

/**
 * A field always reads its owner. Row tags add no argument, while a global tag gates the walk.
 * Matching a cached binding must leave an unregistered trait alone.
 */
function projectTerm(ctx: WorldContext, term: ReadTerm, read: boolean, register: boolean) {
  const row = typeof term === 'function' || isTraitField(term);
  const input = row ? term : term.inputs[0];
  const field = typeof input === 'function' ? undefined : input;
  const trait = typeof input === 'function' ? input : input.trait;
  if (row && trait[$internal].type === 'tag') return null;
  const instance = register
    ? ensureTraitInstance(ctx, trait)
    : getTraitInstance(ctx.traitInstances, trait);
  if (instance === undefined) return;
  return internProjection(instance, row ? 'read' : read || field ? 'globalRead' : 'global', field);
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

const projections = new WeakMap<
  TraitInstance,
  { [M in TraitProjection['type']]?: TraitProjection } & {
    fields?: Map<TraitField, { read?: TraitProjection; globalRead?: TraitProjection }>;
  }
>();

/**
 * One interned entry per instance and mode, so bindings and iterator caches compare identity. An
 * entry is for where the trait is stored, so a trait that has moved gets a new one and nothing
 * compiled for the old storage is found under it.
 */
function internProjection(
  instance: TraitInstance,
  mode: TraitProjection['type'],
  field?: TraitField
): TraitProjection {
  let modes = projections.get(instance);
  if (modes === undefined) projections.set(instance, (modes = {}));
  const storage = instance.trait[$internal].storageKey;
  if (field && (mode === 'read' || mode === 'globalRead')) {
    const fields = (modes.fields ??= new Map());
    let reads = fields.get(field);
    if (!reads) fields.set(field, (reads = {}));
    const entry = reads[mode];
    if (entry?.storage === storage) return entry;
    return (reads[mode] = { instance, type: mode, storage, field });
  }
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
