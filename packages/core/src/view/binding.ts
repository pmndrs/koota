import type { SparseSet } from '@koota/collections';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { isGlobalModifier, isReadModifier } from '../query/modifiers';
import { isSelectionModifier, resolveTargetQuery, sameParams } from '../query/query';
import type { QueryParameter, ReadTerm, TableRow } from '../query/types';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { createCursorCompiler } from '../storage/cursors';
import { fieldPages } from '../storage/stores';
import { isTraitField, readField } from '../trait/field';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import { storageEpoch } from '../trait/trait';
import type { Trait, TraitField, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { Projection, TraitProjection, ValueProjection, ViewBinding, ViewScope } from './types';

/** Handle-only snapshots need no world-specific stores or cached view. */
const entityBinding: ViewBinding = {
  walkBuffers: [],
  walkDepth: 0,
  params: [],
  reads: [],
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
  // Writes bind the whole store. Read projections track moves by storage key, even for one column.
  for (let i = 0; i < instances.length; i++) {
    if (!binding.reads[i] && instances[i].store !== stores[i]) moved = true;
  }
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
    binding.reads.length = 0;
    instances.length = 0;
    stores.length = 0;
    binding.written.length = 0;
    projection.length = 0;
    binding.targets.length = 0;
    projectView(ctx, scope, binding.params, binding, 'bind');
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
    reads: [],
    instances: [],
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
  projectView(ctx, scope, params, binding, 'bind');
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
  return sameParams(binding.params, params) || projectView(ctx, scope, params, binding, 'match');
}

/**
 * Interpret the selection in the same order when binding and when matching a cached binding.
 * Only binding may register a trait. A row term has a store, other arguments have none.
 */
function projectView(
  ctx: WorldContext,
  scope: ViewScope | null,
  params: QueryParameter[],
  binding: ViewBinding,
  mode: 'bind' | 'match'
): boolean {
  const { reads, instances, stores, written, projection, targets } = binding;
  const bind = mode === 'bind';
  let row = 0;
  let argument = 0;
  for (const param of params) {
    if (isIdentifierPair(param) || isIdentifier(param)) continue;
    if (isRelationPair(param)) {
      if (typeof param.target === 'number') continue;
      if (bind) bindPairProjection(ctx, scope, param, binding);
      else if (!matchesPairProjection(ctx, scope, param, projection[argument], targets[argument]))
        return false;
      argument++;
      continue;
    }
    const bare = typeof param === 'function';
    if (!bare && param.type === 'not') continue;
    if (!bare && isSelectionModifier(param)) {
      if (bind) {
        projection.push(param);
        targets.push(undefined);
      } else if (projection[argument++] !== param) return false;
      continue;
    }

    // A Read lists its inputs in argument order. Other modifiers project their data traits.
    const read = !bare && isReadModifier(param);
    const single = bare || isTraitField(param) || isGlobalModifier(param);
    const terms = single ? null : read ? param.inputs : param.traits;
    const count = single ? 1 : terms!.length;
    for (let j = 0; j < count; j++) {
      const term: ReadTerm = single ? param : terms![j];
      const global = typeof term !== 'function' && !isTraitField(term);
      const input = global ? term.inputs[0] : term;
      const field = typeof input === 'function' ? undefined : input;
      const trait = typeof input === 'function' ? input : input.trait;
      const context = trait[$internal];
      if (!global && context.type === 'tag') continue;
      if (!single && !read && context.relation) continue;

      const instance = bind
        ? ensureTraitInstance(ctx, trait)
        : getTraitInstance(ctx.traitInstances, trait);
      if (instance === undefined) return false;
      const part = global
        ? internProjection(instance, read || field ? 'globalRead' : 'global', field)
        : read || field
          ? internProjection(instance, 'read', field)
          : trait;
      if (!bind) {
        if (projection[argument++] !== part) return false;
        if (typeof part === 'function' && stores[row] !== instance.store) return false;
        if (!global) row++;
        continue;
      }

      projection.push(part);
      targets.push(undefined);
      if (global) continue;
      if (typeof part === 'function') written.push(instance);
      reads.push(typeof part !== 'function' && part.type === 'read' ? part : undefined);
      instances.push(instance);
      stores.push(field?.stride === 0 ? fieldPages(instance.store, field.key) : instance.store);
    }
  }
  return bind || argument === projection.length;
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

const projections = new WeakMap<TraitInstance, Record<string, TraitProjection>>();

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
  const context = instance.trait[$internal];
  const storage = context.storageKey;
  const key = field ? mode + field.id : mode;
  const entry = modes[key];
  if (entry?.storage === storage) return entry;
  // Scalars need no cursor. A tuple cursor only binds or copies the selected column.
  let cursor = context.cursor;
  if (field) {
    cursor =
      field.stride === 0
        ? undefined
        : createCursorCompiler(instance.trait.schema, context.storage === 'table', [field.key]);
  }
  return (modes[key] = { instance, type: mode, storage, field, cursor });
}

/** Global values without a cursor are read once for each walk or tables call. */
export function readGlobalValue(
  ctx: WorldContext,
  { instance, field }: ValueProjection,
  eid: number
) {
  return field
    ? readField(ctx, instance, field, eid)
    : instance.trait[$internal].get(ctx, eid, instance.store);
}

/** The cursor bound to a read selection, or the trait's own cursor for a write. */
export function rowCursor(binding: ViewBinding, index: number) {
  const read = binding.reads[index];
  return read ? read.cursor : binding.instances[index].trait[$internal].cursor;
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
