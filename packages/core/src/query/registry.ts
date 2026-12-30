import { syncTraitQuiet } from '../archetype/graph';
import { runAtRest } from '../command/buffer';
import { listeners } from '../hook/hook';
import { SparseSet } from '@koota/collections';
import { warningsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import { createSlotPage, setPage } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { isIdentifierPair } from '../identifier/identifier';
import { lookupAllIdentifierScopes } from '../identifier/lookup';
import type { IdentifierPair } from '../identifier/types';
import { $internal } from '../internal';
import { isRelationPair } from '../relation/relation';
import { getRelationSources } from '../relation/targets';
import type { Relation, RelationPair } from '../relation/types';
import { watchWrites } from '../trait/membership';
import { getTraitInstance } from '../trait/registry';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { dropQuerySubscriptions, subscribeTargetQuery } from './hooks';
import { recheckQuery } from './updates';
import { matchesQuery, matchesQueryWithFilters } from './matching';
import { addEntityToQuery, clearQueryResults } from './membership';

import {
  createQueryHash,
  isSelectionModifier,
  isStableParameter,
  isWorldTerm,
  namesOnlyWorld,
} from './query';
import {
  bindDirectTargetFilter,
  bindTargetFilter,
  hasQuerySubscriptions,
  invalidateQueryTransitions,
} from './reconciliation';
import { findQuerySource, readQueryEntities, stampMembership } from './sources';
import { compileQueryTerms } from './terms';
import {
  consumeTrackingBatch,
  createTrackingReader,
  endUnreadStamps,
  matchesTrackingQuery,
} from './tracking';
import type {
  InlineQueryKey,
  InlineQueryNode,
  Modifier,
  Query,
  QueryInstance,
  QueryParameter,
  ResolvedRelationFilter,
  TargetShape,
  TargetTerms,
} from './types';

function addsNoMembership(param: QueryParameter): boolean {
  return isSelectionModifier(param) || isWorldTerm(param);
}

export function registerQuery<T extends QueryParameter[]>(
  ctx: WorldContext,
  parameters: T
): QueryInstance {
  const query: QueryInstance = {
    version: 0,
    ctx,
    // Views keep the full selection. Matching and tracking depend only on membership terms.
    parameters: parameters.some(addsNoMembership)
      ? parameters.filter((param) => !addsNoMembership(param))
      : parameters,
    identifierFilters: undefined,
    hash: '',
    queryId: -1,
    traitInstances: [],
    masks: [],
    trackingGroups: [],
    entities: new SparseSet(),
    exposed: null!,
    iterating: 0,
    readers: 0,
    isTracking: false,
    filters: null,
    reader: null,
    notIndex: -1,
    inlineNodes: null,
    anchored: false,
    listSlots: [],
    cleanup: null,

    inputs: null,
    addSubscriptions: null,
    removeSubscriptions: null,
    layoutCache: null,
    listed: true,
    nodes: null,
    rowMasks: [],
    rowFilter: null,
    rowReaders: null,
    sparseTerms: [],
    watched: false,
    dropped: false,
    seenAt: -1,
    exitedAt: -1,
    stamp: -1,
    stampBase: 0,
    sequence: null,
    counted: 0,
    usesTables: false,
    countedAt: -1,
    traitless: false,
    ofWorld: namesOnlyWorld(parameters),
    viewBindings: [],
    targetShapes: null,
  };

  const checksTraitless = compileQueryTerms(ctx, query);
  query.traitless = checksTraitless;
  query.hash = createQueryHash(parameters);
  // A trait registration hook can build the same query while its terms are being compiled.
  const registered = ctx.queriesHashMap.get(query.hash);
  if (registered !== undefined) return registered;
  ctx.queriesHashMap.set(query.hash, query);
  // A query that only tests which traits an entity holds is read from where they are stored.
  if (!query.isTracking && query.filters === null && query.identifierFilters === undefined) {
    query.listSlots = new Array<number>(query.traitInstances.length).fill(-1);
    query.exposed = query.entities;
    query.listed = false;
    findQuerySource(ctx, query);
    return query;
  }
  try {
    const targetCandidates = registerQueryDependencies(ctx, query);
    seedQuery(ctx, query, targetCandidates);
  } catch (error) {
    dropQuery(ctx, query);
    throw error;
  }
  return query;
}

/**
 * Has a query tell its subscribers of the entities that enter and leave it from here on. A
 * query with a list already does. One without joins the query lists of its traits, so a change
 * to any of them reaches it, and it works out each event from what the entity held before and
 * what it holds now.
 */
export function watchQuery(ctx: WorldContext, query: QueryInstance) {
  if (query.watched) return;
  if (query.isTracking) {
    // A tracking query starts to keep what it would report now, so an exit can be told too.
    query.watched = true;
    ensureQueryInputs(query);
    const { dense, aliveCount } = ctx.entityIndex;
    for (let i = 0; i < aliveCount; i++) {
      if (matchesTrackingQuery(ctx, query, dense[i])) query.entities.add(dense[i]);
    }
    // A write to a trait it reads the changes of reaches it when it happens.
    const cleanup = (query.cleanup ??= []);
    const groups = query.trackingGroups;
    for (let i = 0; i < groups.length; i++) {
      const { bitmasks, type } = groups[i];
      if (type !== 'change') continue;
      for (let g = 0; g < bitmasks.length; g++) {
        for (let bits = bitmasks[g] ?? 0; bits !== 0; bits &= bits - 1) {
          const watchers = ctx.traitsByBit[g][31 - Math.clz32(bits & -bits)].changeWatchers;
          if (watchers.includes(query)) continue;
          watchers.push(query);
          cleanup.push(() => watchers.splice(watchers.indexOf(query), 1));
        }
      }
    }
    return;
  }
  if (query.listed) return;
  // Events move the version from here on. A reader of an older sequence learns of what changed
  // since it was gathered.
  if (stampMembership(query) !== query.stamp) query.version++;
  query.watched = true;
  const all = query.traitInstances;
  for (let i = 0; i < all.length; i++) {
    if (all.indexOf(all[i]) === i) {
      joinList(all[i].queries, query, i);
      all[i].quiet = false;
    }
  }
  // Spawn and destroy tell a query that an entity without traits satisfies.
  if (query.traitless) {
    query.notIndex = ctx.notQueries.length;
    ctx.notQueries.push(query);
  }
}

/**
 * A static query that filters by key leaves the trait's query list for a list under its key.
 * Assigning or releasing a key then reconciles the queries for that key alone, however many
 * keys are queried. Tracking queries stay on the trait so they keep receiving its events.
 */
function joinKeyQueries(ctx: WorldContext, query: QueryInstance, pair: IdentifierPair) {
  const queries = ctx.traitInstances[pair.identifier.id]!.identifier!.queries;
  const list = queries.get(pair.target);
  if (list === undefined) queries.set(pair.target, [query]);
  else if (!list.includes(query)) list.push(query);
  listeners.revision++;
}

function leaveKeyQueries(ctx: WorldContext, query: QueryInstance, pair: IdentifierPair) {
  const queries = ctx.traitInstances[pair.identifier.id]?.identifier?.queries;
  const list = queries?.get(pair.target);
  if (list === undefined) return;
  const rest = list.filter((other) => other !== query);
  if (rest.length === 0) queries!.delete(pair.target);
  else queries!.set(pair.target, rest);
  listeners.revision++;
}

/** Collect a batch when several inputs can report the same entity. */
function ensureQueryInputs(query: QueryInstance) {
  query.inputs ??= {
    depth: 0,
    query,
    subjects: undefined,
    tracked: query.isTracking ? [] : undefined,
  };
}

/** Subscribe to the inputs that can change this result and find the narrowest source of candidates. */
function registerQueryDependencies(ctx: WorldContext, query: QueryInstance) {
  const all = query.traitInstances;
  const relationFilters = query.filters?.pairs ?? [];

  query.listSlots = new Array<number>(all.length + relationFilters.length).fill(-1);
  const keyFilters = query.isTracking ? undefined : query.identifierFilters;
  // A required pair with a concrete target bounds a static query to the sources of that target.
  const anchor =
    query.isTracking || keyFilters !== undefined
      ? undefined
      : relationFilters.find((filter) => filter.term === 1 && typeof filter.target === 'number');
  const anchorRelation =
    anchor && getTraitInstance(ctx.traitInstances, anchor.relation[$internal].trait)!;
  query.anchored = anchorRelation !== undefined;
  for (let i = 0; i < all.length; i++) {
    const instance = all[i];
    if (all.indexOf(instance) !== i) continue;
    // The key lists reconcile a static query for every identifier it filters by key.
    if (keyFilters?.some((pair) => pair.identifier.id === instance.trait.id)) continue;
    if (anchorRelation === undefined) {
      joinList(getQueryList(query, instance), query, i);
      instance.quiet = false;
      if (!query.isTracking) instance.keptQueryCount++;
    } else if (!instance.anchorRelations.includes(anchorRelation)) {
      instance.anchorRelations.push(anchorRelation);
      instance.quiet = false;
      listeners.revision++;
    }
  }
  if (keyFilters !== undefined) for (const pair of keyFilters) joinKeyQueries(ctx, query, pair);

  if (query.filters !== null) {
    const groups = query.filters.orGroups;
    for (const values of [query.filters.requiredValues, ...groups.map((group) => group.values)]) {
      if (values === null) continue;
      for (const { instance } of values) {
        const queries = (instance.valueQueries ??= []);
        if (queries.includes(query)) continue;
        queries.push(query);
        // A predicate written inline is a new query on every call, and none of them is released.
        if (warningsEnabled && queries.length === 32) {
          console.warn(
            'Koota: 32 Where queries read the same trait, and every write to it checks each one. A predicate written inline registers a new query on every call. Define the predicate once and reuse it.'
          );
        }
        watchWrites(ctx, instance);
        (query.cleanup ??= []).push(() => {
          queries.splice(queries.indexOf(query), 1);
          if (queries.length !== 0) return;
          instance.valueQueries = null;
          syncTraitQuiet(instance);
        });
      }
    }
    // A walk in progress writes its rows back and has no one to tell of them. A query registered
    // inside a scope tests every entity again once the world is at rest.
    if (
      ctx.deferDepth !== 0 &&
      (query.filters.requiredValues !== null || groups.some((group) => group.values.length !== 0))
    ) {
      runAtRest(ctx, () => {
        if (ctx.queriesHashMap.get(query.hash) !== query) return;
        const { dense, aliveCount } = ctx.entityIndex;
        for (let i = 0; i < aliveCount; i++) recheckQuery(query, dense[i], false);
      });
    }
  }

  query.exposed = query.isTracking ? new SparseSet() : query.entities;

  // Spawn resets tracking queries and adds entities that satisfy a query without traits.
  // Fresh entities own no keys, so identifier queries reset their trackers on eviction instead.
  if (query.traitless) {
    query.notIndex = ctx.notQueries.length;
    ctx.notQueries.push(query);
  }

  // Entities already related to a concrete target are the only candidates such a query can match.
  let targetCandidates: readonly Entity[] | undefined;

  if (relationFilters.length) ensureQueryInputs(query);
  for (let k = 0; k < relationFilters.length; k++) {
    const pair = relationFilters[k];
    const relationTrait = pair.relation[$internal].trait;
    const relationTraitInstance = getTraitInstance(ctx.traitInstances, relationTrait);
    if (relationTraitInstance && anchorRelation !== undefined) {
      if (!relationTraitInstance.anchorRelations.includes(anchorRelation)) {
        relationTraitInstance.anchorRelations.push(anchorRelation);
        relationTraitInstance.quiet = false;
        listeners.revision++;
      }
    } else if (
      relationTraitInstance &&
      getRelationSlot(query, relationTraitInstance) === all.length + k
    ) {
      if (
        keyFilters !== undefined &&
        relationFilters.some((filter) => filter.relation === pair.relation && filter.term === 1)
      ) {
        const identifiers = (relationTraitInstance.relationQueryIdentifiers ??= []);
        if (!identifiers.includes(keyFilters[0].identifier))
          identifiers.push(keyFilters[0].identifier);
      } else {
        joinList(relationTraitInstance.relationQueries, query, all.length + k);
      }
    }

    if (typeof pair.target === 'number') {
      // A query is indexed by every target it names, so it can be dropped once that target is gone.
      const eid = getEntityId(pair.target);
      const page =
        ctx.targetQueries[eid >>> 10] ?? setPage(ctx.targetQueries, eid >>> 10, createSlotPage());
      const targetQueries = (page[eid & 1023] ??= []);
      if (!targetQueries.includes(query)) targetQueries.push(query);
      // Only a required pair narrows the candidates.
      const sources = getRelationSources(ctx, pair.relation, pair.target);
      if (
        pair.term === 1 &&
        (targetCandidates === undefined || sources.length < targetCandidates.length)
      ) {
        targetCandidates = sources;
      }
    }

    if (pair.resolvedTargetQuery) {
      const targetQuery = ensureQueryInstance(ctx, pair.resolvedTargetQuery);
      if (targetQuery.isTracking) consumeTrackingBatch(targetQuery);
      // A target query may keep no list, so the filter keeps the targets that match for itself.
      const matches = pair.targetQueryMatches!;
      const { dense, length } = readQueryEntities(targetQuery);
      for (let i = 0; i < length; i++) matches.add(dense[i]);

      const inputs = query.inputs!;
      inputs.depth = Math.max(inputs.depth, (targetQuery.inputs?.depth ?? 0) + 1);
      const cleanup = (query.cleanup ??= []);
      // The targets are kept here, so the traits that decide them have a kept query to reconcile.
      const deciding = new Set(targetQuery.traitInstances);
      for (const instance of deciding) instance.keptQueryCount++;
      cleanup.push(() => {
        for (const instance of deciding) instance.keptQueryCount--;
      });
      const direct =
        pair.term === 1 &&
        query.parameters.length === 1 &&
        relationTraitInstance !== undefined &&
        !targetQuery.isTracking &&
        !targetQuery.inputs
          ? bindDirectTargetFilter(ctx, query, relationTraitInstance, pair)
          : undefined;
      for (const added of [true, false]) {
        const update = direct ?? bindTargetFilter(ctx, query, pair, added ? 'add' : 'remove');
        cleanup.push(
          subscribeTargetQuery(
            targetQuery,
            (target) => {
              if (added) matches.add(target);
              else matches.remove(target);
              update(target);
            },
            added
          )
        );
      }
    }
  }
  return targetCandidates;
}

function seedQuery(
  ctx: WorldContext,
  query: QueryInstance,
  targetCandidates: readonly Entity[] | undefined
) {
  const hasFilters = query.filters !== null;
  const index = ctx.entityIndex;
  let candidates: readonly Entity[];
  let candidateCount: number;
  if (query.identifierFilters !== undefined) {
    // A key bounds the candidates. The matcher checks every remaining term.
    candidates = lookupAllIdentifierScopes(ctx, query.identifierFilters[0]);
    candidateCount = candidates.length;
  } else if (targetCandidates !== undefined && !query.isTracking) {
    candidates = targetCandidates;
    candidateCount = targetCandidates.length;
  } else {
    candidates = index.dense;
    candidateCount = index.aliveCount;
  }

  if (query.trackingGroups.length > 0) {
    createTrackingReader(ctx, query, candidates, candidateCount);
  } else {
    for (let i = 0; i < candidateCount; i++) {
      const entity = candidates[i];
      const match = hasFilters
        ? matchesQueryWithFilters(ctx, query, entity)
        : matchesQuery(ctx, query, entity);
      if (match) addEntityToQuery(query, entity);
    }
  }
}

/** The list on a trait instance a query belongs to, by the events it wants. */
function getQueryList(query: QueryInstance, instance: TraitInstance): QueryInstance[] {
  return query.isTracking ? instance.trackingQueries : instance.queries;
}

function joinList(list: QueryInstance[], query: QueryInstance, slot: number) {
  query.listSlots[slot] = list.length;
  list.push(query);
  listeners.revision++;
  invalidateQueryTransitions(list);
}

function leaveList(
  list: QueryInstance[],
  query: QueryInstance,
  slot: number,
  instance: TraitInstance,
  relation: boolean
) {
  const index = query.listSlots[slot];
  if (index === -1) return;
  query.listSlots[slot] = -1;
  const last = list.pop()!;
  if (index < list.length) {
    list[index] = last;
    last.listSlots[relation ? getRelationSlot(last, instance) : getTraitSlot(last, instance)] = index;
  }
  listeners.revision++;
  invalidateQueryTransitions(list);
}

/** A trait repeated in a query joins its list once, under the first occurrence. */
function getTraitSlot(query: QueryInstance, instance: TraitInstance): number {
  return query.traitInstances.indexOf(instance);
}

function getRelationSlot(query: QueryInstance, instance: TraitInstance): number {
  const filters = query.filters!.pairs;
  for (let k = 0; k < filters.length; k++) {
    if (filters[k].relation[$internal].trait === instance.trait) {
      return query.traitInstances.length + k;
    }
  }
  return -1;
}

/** Remove a cached query and its subscriptions when its relation target is destroyed. */
export function dropQuery(ctx: WorldContext, query: QueryInstance) {
  clearQueryResults(query);
  if (query.inlineNodes !== null) {
    for (let node of query.inlineNodes) {
      node.query = null;
      node.params = null;
      // Preserve shared prefixes until their last query is dropped.
      while (
        node.parent !== null &&
        node.query === null &&
        (node.next === null || node.next.size === 0)
      ) {
        node.parent.next!.delete(node.key!);
        node = node.parent;
      }
    }
    query.inlineNodes = null;
  }
  dropQuerySubscriptions(query);
  if (query.cleanup !== null) {
    for (let i = 0; i < query.cleanup.length; i++) query.cleanup[i]();
    query.cleanup = null;
  }

  const all = query.traitInstances;
  for (let i = 0; i < all.length; i++) {
    const instance = all[i];
    if (query.listed && !query.isTracking && query.listSlots[i] !== -1) instance.keptQueryCount--;
    leaveList(getQueryList(query, instance), query, i, instance, false);
    endUnreadStamps(instance);
    syncTraitQuiet(instance);
    // A loss tag nobody reads is no longer handed out.
    if (instance.lossOf !== null && instance.trackingQueries.length === 0) {
      instance.lossOf.loss = null;
    }
  }
  const filters = query.filters?.pairs ?? [];
  for (let k = 0; k < filters.length; k++) {
    const trait = filters[k].relation[$internal].trait;
    const instance = getTraitInstance(ctx.traitInstances, trait);
    if (instance) leaveList(instance.relationQueries, query, all.length + k, instance, true);
  }
  if (!query.isTracking && query.identifierFilters !== undefined) {
    for (const pair of query.identifierFilters) leaveKeyQueries(ctx, query, pair);
  }

  if (query.notIndex !== -1) {
    const notQueries = ctx.notQueries;
    const last = notQueries.pop()!;
    if (query.notIndex < notQueries.length) {
      notQueries[query.notIndex] = last;
      last.notIndex = query.notIndex;
    }
    query.notIndex = -1;
  }

  for (const pair of filters) {
    if (typeof pair.target !== 'number') continue;
    const eid = getEntityId(pair.target);
    const page = ctx.targetQueries[eid >>> 10];
    const targetQueries = page?.[eid & 1023];
    if (!targetQueries) continue;
    const index = targetQueries.indexOf(query);
    if (index === -1) continue;
    const last = targetQueries.pop()!;
    if (index < targetQueries.length) targetQueries[index] = last;
    if (targetQueries.length === 0) page[eid & 1023] = undefined;
  }

  if (ctx.queriesHashMap.get(query.hash) === query) ctx.queriesHashMap.delete(query.hash);
  query.dropped = true;

  if (query.queryId >= 0 && ctx.queryInstances[query.queryId] === query) {
    ctx.queryInstances[query.queryId] = undefined;
  }
}

/**
 * Drop the cached queries that name the entity as a relation target. A query that needs the pair
 * to match cannot match once its target dies. Any other is built again if it is queried later, so
 * it goes too unless it has subscribers.
 */
export function dropTargetQueries(ctx: WorldContext, targetQueries: QueryInstance[], entity: Entity) {
  for (let i = targetQueries.length - 1; i >= 0; i--) {
    const query = targetQueries[i];
    const disposable = !hasQuerySubscriptions(query);
    const filters = query.filters!.pairs;
    for (let k = 0; k < filters.length; k++) {
      const pair = filters[k];
      if (pair.target === entity && (disposable || needsPair(query, pair))) {
        dropQuery(ctx, query);
        break;
      }
    }
  }
}

/** The query matches only entities that hold the pair, or that added or changed it. */
function needsPair(query: QueryInstance, pair: ResolvedRelationFilter): boolean {
  if (pair.term !== 4) return pair.term === 1;
  const groups = query.trackingGroups;
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (group.pairs !== null && group.pairs.includes(pair)) {
      return group.logic === 'and';
    }
  }
  return false;
}

/** Find or create the world’s instance for an inline parameter list. */
export function ensureInlineQuery(ctx: WorldContext, params: QueryParameter[]): QueryInstance {
  const hash = createQueryHash(params);
  let query = ctx.queriesHashMap.get(hash);
  if (!query) {
    query = registerQuery(ctx, params);
  }
  return query;
}

/** Find or create the world’s instance for a reusable query. */
export function ensureQueryInstance(ctx: WorldContext, query: Query): QueryInstance {
  let instance = ctx.queryInstances[query.id];
  if (instance) return instance;

  instance = ctx.queriesHashMap.get(query.hash);
  if (!instance) {
    instance = registerQuery(ctx, query.parameters);
    if (query.id >= ctx.queryInstances.length) {
      ctx.queryInstances.length = query.id + 1;
    }
    ctx.queryInstances[query.id] = instance;
    instance.queryId = query.id;
  }
  return instance;
}

/**
 * One lookup per parameter, shared by full queries and first-match queries. The node the terms
 * end at has their query, unless they name a relation target. A pair that names a target takes
 * the step of its relation, whatever the target, so terms that differ only by target end at one
 * node. It has their target shape, which is for every target, or leads on to the query of each.
 * The step is keyed by what the relation keeps for itself, which no term is.
 */
export function findInlineQuery(ctx: WorldContext, params: QueryParameter[]): InlineQueryNode | null {
  let node = ctx.inlineQueries;
  for (let i = 0; i < params.length; i++) {
    const children = node.next;
    if (children === null) return null;
    const param = params[i];
    const next = children.get(param) ?? findInlinePairNode(children, param);
    if (next === undefined) return null;
    node = next;
  }
  return node;
}

/** Fresh pairs share a path by definition. Kept out of line so trait lookups stay small. */
function findInlinePairNode(
  children: Map<InlineQueryKey, InlineQueryNode>,
  param: QueryParameter
): InlineQueryNode | undefined {
  if ('relation' in param && typeof param.target === 'number' && isRelationPair(param)) {
    return children.get((param.relation as Relation<Trait>)[$internal]);
  }
  if ('identifier' in param && isIdentifierPair(param)) {
    return children.get(param.identifier)?.next?.get(param.target);
  }
  return undefined;
}

/**
 * A query kept for its targets is under its terms, by the relation and the target of each pair
 * that names one, in their order.
 */
export function findInlineTargets(
  node: InlineQueryNode,
  params: QueryParameter[]
): InlineQueryNode | null {
  let found: InlineQueryNode | undefined = node;
  for (let i = 0; i < params.length && found !== undefined; i++) {
    const param = params[i];
    if (namesTarget(param)) {
      found = found.next?.get(param.relation[$internal])?.next?.get(param.target as Entity);
    }
  }
  return found === undefined || found.query === null ? null : found;
}

/**
 * Lists a query under stable parameters, identifier keys and concrete relation targets. Queries that name a
 * target keep their tree entries so dropping the query can prune every path that reaches it.
 */
export function rememberInlineQuery(
  ctx: WorldContext,
  params: QueryParameter[],
  query: QueryInstance
) {
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (isStableParameter(param) || isIdentifierPair(param)) continue;
    if (!isRelationPair(param) || typeof param.target !== 'number') return;
  }
  let node = ctx.inlineQueries;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (isStableParameter(param)) {
      node = ensureInlineNode(node, param);
      continue;
    }
    if (isIdentifierPair(param)) {
      node = ensureInlineNode(ensureInlineNode(node, param.identifier), param.target);
      continue;
    }
    node = ensureInlineNode(node, (param as RelationPair).relation[$internal]);
  }
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (!namesTarget(param)) continue;
    const step = ensureInlineNode(node, param.relation[$internal]);
    node = ensureInlineNode(step, param.target as Entity);
  }
  node.params = params;
  node.query = query;
  if (node.parent !== null) (query.inlineNodes ??= []).push(node);
}

/** A node of the tree of inline queries. The root of a world's has no parent and no key. */
export function createInlineNode(
  parent: InlineQueryNode | null = null,
  key: InlineQueryKey | null = null
): InlineQueryNode {
  return { next: null, params: null, query: null, parent, key, shape: null, pairIndex: -1 };
}

/** The target that terms of a target shape name. */
export function readNamedTarget(node: InlineQueryNode, params: QueryParameter[]): Entity {
  return (params[node.pairIndex] as RelationPair).target as Entity;
}

/** Whether a term is a pair that names a target of a relation. */
function namesTarget(param: QueryParameter): param is RelationPair {
  return typeof param !== 'function' && isRelationPair(param) && typeof param.target === 'number';
}

/**
 * Whether a term only tests which traits an entity holds, in a way a query answers without a
 * list: a trait, a relation with any target, a selection, or traits an entity must not hold.
 */
function testsTraits(param: QueryParameter): boolean {
  if (typeof param === 'function') return true;
  if (isIdentifierPair(param)) return false;
  if (isRelationPair(param)) return param.target === '*';
  if (isSelectionModifier(param)) return true;
  if (isWorldTerm(param)) return false;
  const { type, pairs, modifiers } = param as Modifier;
  return (type === 'read' || type === 'not') && pairs === null && modifiers === null;
}

/**
 * The target shape of a parameter list, if it has one: a single pair that names a target, and
 * other terms that only test which traits an entity holds and are the same objects on every
 * call. The query of the shape is the same terms with any target. It keeps no list, and neither
 * does the shape. The terms are listed in the tree once, where every target finds them.
 */
export function findTargetShape(ctx: WorldContext, params: QueryParameter[]): InlineQueryNode | null {
  let pairIndex = -1;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (namesTarget(param)) {
      if (pairIndex !== -1) return null;
      pairIndex = i;
    } else if (!isStableParameter(param) || !testsTraits(param)) return null;
  }
  if (pairIndex === -1) return null;
  const relation = (params[pairIndex] as RelationPair).relation as Relation<Trait>;
  const any = params.slice();
  any[pairIndex] = relation('*');
  const query = ensureInlineQuery(ctx, any);
  const instance = getTraitInstance(ctx.traitInstances, relation[$internal].trait)!;
  const shapes = (query.targetShapes ??= []);
  let shape: TargetShape | undefined;
  for (let i = 0; i < shapes.length; i++) if (shapes[i].relation === instance) shape = shapes[i];
  if (shape === undefined) {
    shape = {
      isTracking: false,
      viewBindings: [],
      filters: null,
      masks: query.masks,
      nodes: null,
      rowFilter: null,
      query,
      relation: instance,
      members: new Uint8Array(0),
      flaggedFrom: null,
      flagged: 0,
      seen: 0,
      byArchetype: false,
      outside: [],
      every: false,
      everyAt: -1,
      subscriptions: null,
      subscribed: 0,
    };
    shapes.push(shape);
  }
  let node = ctx.inlineQueries;
  for (let i = 0; i < params.length; i++) {
    node = ensureInlineNode(node, i === pairIndex ? relation[$internal] : params[i]);
  }
  if (node.shape === null) {
    node.params = params;
    node.shape = shape;
    node.pairIndex = pairIndex;
  }
  return node;
}

/**
 * Lists the query of compiled terms under its target. It is dropped with the other paths to it.
 * Terms of a target shape are listed once, for every target.
 */
export function rememberTargetQuery(
  ctx: WorldContext,
  terms: TargetTerms,
  target: Entity
): InlineQueryNode {
  const params = terms(target);
  const shaped = findTargetShape(ctx, params);
  if (shaped !== null) {
    const site = ensureInlineNode(ctx.inlineQueries, terms);
    site.params = shaped.params;
    site.shape = shaped.shape;
    return site;
  }
  const query = ensureInlineQuery(ctx, params);
  const node = ensureInlineNode(ensureInlineNode(ctx.inlineQueries, terms), target);
  node.params = params;
  node.query = query;
  (query.inlineNodes ??= []).push(node);
  return node;
}

function ensureInlineNode(node: InlineQueryNode, key: InlineQueryKey) {
  const next = (node.next ??= new Map());
  let child = next.get(key);
  if (child === undefined) {
    child = createInlineNode(
      node.parent !== null || typeof key === 'number' || typeof key === 'string' ? node : null,
      key
    );
    next.set(key, child);
  }
  return child;
}
