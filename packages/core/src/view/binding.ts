import type { SparseSet } from '@koota/collections';
import { assertEntityAlive } from '../entity/entity-index';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { isIdentifier, isIdentifierPair } from '../identifier/identifier';
import { $internal } from '../internal';
import { requiresTrait } from '../query/matching';
import { isGlobalModifier, isReadModifier } from '../query/modifiers';
import { isModifier, resolveTargetQuery, sameParams } from '../query/query';
import type { QueryParameter } from '../query/types';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { DESTROYED_WORD, REMOVED_WORD } from '../trait/mask-table';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { ensureViewIterators } from './iteration';
import type { Projection, ViewBinding, ViewScope } from './types';

/** Handle-only snapshots need no world-specific stores or cached view. */
const entityBinding: ViewBinding = {
  scope: null,
  iterationBuffers: undefined,
  params: [],
  traits: [],
  stores: [],
  written: [],
  projection: [],
  targets: [],
  view: null,
  iterators: null,
  untracked: -1,
  rowWalks: null,
  rowsWalkedAt: -1,
  rowRefusal: null,
};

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
    scope,
    iterationBuffers: undefined,
    params,
    traits: [],
    stores: [],
    written: [],
    projection: [],
    targets: [],
    view: null,
    iterators: null,
    untracked: -1,
    rowWalks: null,
    rowsWalkedAt: -1,
    rowRefusal: null,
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
      if (isGlobalModifier(param) || isReadModifier(param)) {
        // A Read holds terms, each a trait of the row or a Global. A bare Global is its own term.
        const read = isReadModifier(param);
        const count = read ? param.inputs.length : 1;
        for (let t = 0; t < count; t++) {
          const term = read ? param.inputs[t] : param;
          const row = typeof term === 'function';
          const trait = row ? term : term.inputs[0];
          if (row && trait[$internal].type === 'tag') continue;
          const entry = projection[argument++];
          if (entry === undefined || typeof entry === 'function') return false;
          if (entry.mode !== (row ? 'read' : read ? 'globalRead' : 'global')) return false;
          if (entry.instance !== getTraitInstance(ctx.traitInstances, trait)) return false;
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

/** A live query guarantees its required traits. Other selections check the row when read. */
export function bindRowGet(
  ctx: WorldContext,
  { scope, traits }: ViewBinding,
  read: (entity: Entity) => unknown
): (entity: Entity) => unknown {
  const checks: { instance: TraitInstance; historyWord: number }[] = [];
  for (const trait of traits) {
    const instance = ensureTraitInstance(ctx, trait);
    // An exposed tracking batch can outlive changes to the entity's current traits.
    if (scope && !scope.isTracking && requiresTrait(scope.masks, instance)) continue;
    let historyWord = 0;
    if (scope?.retains) {
      // Removed terms keep their last value. Other traits may be read if held at destruction.
      const tracksRemoval = scope.trackingGroups.some(
        (group) =>
          group.type === 'remove' &&
          group.pairs === null &&
          ((group.bitmasks[instance.generationId] ?? 0) & instance.bitflag) !== 0
      );
      historyWord = tracksRemoval ? REMOVED_WORD : DESTROYED_WORD;
    }
    checks.push({ instance, historyWord });
  }
  if (checks.length === 0) return read;
  return (entity) => {
    // A detached relation list can still contain a handle whose slot has been reused.
    if (scope === null) assertEntityAlive(ctx, entity);
    const eid = getEntityId(entity);
    const pageId = eid >>> 10;
    const slot = (eid & 1023) << 2;
    for (const { instance, historyWord } of checks) {
      const page = instance.masks[pageId];
      if ((page[slot] & instance.bitflag) !== 0) continue;
      if (historyWord !== 0 && (page[slot + historyWord] & instance.bitflag) !== 0) continue;
      throw new Error(
        `Koota: [TRAIT_PRESENT] No readable value for trait ${instance.trait.id} on entity ${entity}.`
      );
    }
    return read(entity);
  };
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
