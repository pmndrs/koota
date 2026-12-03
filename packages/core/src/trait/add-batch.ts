import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { reconcileTraitQueryLists } from '../query/reconciliation';
import { checkQueryTracking } from '../query/tracking';
import type { EventType, QueryInstance } from '../query/types';
import { batchQueryUpdates, queueQueryRecheck, recheckQuery } from '../query/updates';
import { noop } from '../storage/accessors';
import type { WorldContext } from '../world/types';
import { emitTraitAdded } from './hooks';
import { setTraitMembership } from './membership';
import type { ConfigurableTrait, Trait, TraitInstance } from './types';

type AddEvent = TraitInstance | { data: TraitInstance; target: string | number } | (() => void);

/** Structural commands run one at a time in each world, so its adds share these buffers. */
export type AddBatch = {
  /** World-owned instances can stay in these slots until the buffer is reused or the world resets. */
  plain: TraitInstance[];
  plainCount: number;
  queries: QueryInstance[];
  /** Tracking queries on entities whose ordered relations the add also changed. */
  related: Map<QueryInstance, Set<Entity>> | undefined;
  tracking: {
    query: QueryInstance;
    event: EventType;
    generation: number;
    bit: number;
    related: Entity | undefined;
  }[];
  events: (AddEvent | undefined)[];
  eventCount: number;
  publishing: Entity | undefined;
};

/**
 * Collect registered plain traits in order. General dispatch starts at the first other argument.
 */
export function addPlainPrefix(
  ctx: WorldContext,
  entity: Entity,
  traits: readonly ConfigurableTrait[],
  batch: AddBatch
) {
  const eid = getEntityId(entity);
  const pageId = eid >>> 10;
  const slot = (eid & 1023) << 2;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    let trait: Trait;
    let params: Record<string, any> | undefined;
    if (typeof config === 'function') trait = config;
    else if (Array.isArray(config)) {
      trait = config[0];
      params = config[1];
    } else return i;
    const instance = ctx.traitInstances[trait.id];
    const definition = trait[$internal];
    if (instance === undefined || definition.kind !== 'trait') return i;
    if ((instance.masks[pageId][slot] & instance.bitflag) !== 0) continue;
    // Tags need only membership. Keep their no-op out of the storage initializer call site.
    if (definition.add !== noop) definition.add(ctx, eid, instance.store, params);
    commitBatchMembership(ctx, entity, instance, batch);
    batch.plain[batch.plainCount++] = instance;
  }
  return traits.length;
}

/** The general dispatcher uses the same commit once it reaches a special or unregistered trait. */
export function collectAddedTrait(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  batch: AddBatch
) {
  commitBatchMembership(ctx, entity, instance, batch);
  queueAddEvent(batch, instance);
}

/** @inline */
function commitBatchMembership(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  batch: AddBatch
) {
  setTraitMembership(ctx, entity, instance);
  if (instance.reconcileMembership !== undefined) collectAddQueries(ctx, entity, instance, batch);
}

/** Ordinary static queries only need their final membership checked once. */
function collectAddQueries(
  ctx: WorldContext,
  entity: Entity,
  instance: TraitInstance,
  batch: AddBatch
) {
  if (instance.anchorRelations.length || instance.trackingQueries.length) {
    reconcileTraitQueryLists(ctx, entity, instance, 'add');
  } else {
    const queries = instance.queries;
    for (let i = 0; i < queries.length; i++) queueAddQuery(batch, queries[i], false);
  }
}

/** Clearing delivered slots keeps the buffer available for the next entity. */
/** @inline */
export function queueAddEvent(batch: AddBatch, event: AddEvent) {
  batch.events[batch.eventCount++] = event;
}

export function publishAddBatch(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  failure: { error: unknown } | undefined
) {
  if (batch.queries.length || batch.tracking.length)
    failure = publishAddQueries(ctx, entity, batch, failure);
  if (ctx.observesTraitAdds) {
    for (let i = 0; i < batch.plainCount; i++) {
      try {
        emitTraitAdded(entity, batch.plain[i], undefined);
      } catch (error) {
        failure ??= { error };
      }
    }
  }
  batch.plainCount = 0;
  if (batch.eventCount) failure = publishAddEvents(entity, batch, failure);
  if (failure) throw failure.error;
}

function publishAddQueries(
  ctx: WorldContext,
  entity: Entity,
  batch: AddBatch,
  failure: { error: unknown } | undefined
) {
  batch.publishing = entity;
  try {
    if (ctx.subscribedQueryCount) batchQueryUpdates(ctx, entity, reconcileAddBatch, batch);
    else reconcileAddBatch(ctx, entity, batch);
  } catch (error) {
    failure ??= { error };
  } finally {
    batch.publishing = undefined;
    while (batch.queries.length) batch.queries.pop()!.pendingAdd = 0;
    if (batch.tracking.length) batch.tracking.length = 0;
    batch.related?.clear();
  }
  return failure;
}

function publishAddEvents(entity: Entity, batch: AddBatch, failure: { error: unknown } | undefined) {
  for (let i = 0; i < batch.eventCount; i++) {
    const event = batch.events[i]!;
    batch.events[i] = undefined;
    try {
      if (typeof event === 'function') event();
      else if ('target' in event) emitTraitAdded(entity, event.data, event.target);
      else emitTraitAdded(entity, event, undefined);
    } catch (error) {
      failure ??= { error };
    }
  }
  batch.eventCount = 0;
  return failure;
}

/** A newly added edge publishes its own filtered hook once the target queries have settled. */
export function addedPairInBatch(batch: AddBatch, data: TraitInstance, target: Entity) {
  for (let i = 0; i < batch.eventCount; i++) {
    const event = batch.events[i]!;
    if ('target' in event && event.data === data && event.target === target) return true;
  }
  return false;
}

/** A tracking hit can publish a new event for an entity already in the query. */
export function queueAddQuery(batch: AddBatch, query: QueryInstance, tracked: boolean) {
  if (!query.pendingAdd) {
    batch.queries.push(query);
    query.pendingAdd = 1;
  }
  if (tracked) query.pendingAdd = 2;
}

export function trackAddQuery(
  batch: AddBatch,
  query: QueryInstance,
  event: EventType,
  generation: number,
  bit: number,
  related?: Entity
) {
  batch.tracking.push({ query, event, generation, bit, related });
  if (related === undefined) queueAddQuery(batch, query, true);
  else {
    const queries = (batch.related ??= new Map());
    const subjects = queries.get(query);
    if (subjects) subjects.add(related);
    else queries.set(query, new Set([related]));
  }
}

function reconcileAddBatch(ctx: WorldContext, entity: Entity, batch: AddBatch) {
  // Key filters and membership now see the same entity regardless of argument order.
  for (let i = 0; i < batch.tracking.length; i++) {
    const hit = batch.tracking[i];
    checkQueryTracking(ctx, hit.query, hit.related ?? entity, hit.event, hit.generation, hit.bit);
  }
  for (let i = 0; i < batch.queries.length; i++) {
    const query = batch.queries[i];
    recheckAddedSubject(ctx, query, entity, query.pendingAdd === 2);
  }
  if (batch.related?.size) /* @cold */ {
    for (const [query, subjects] of batch.related) {
      for (const subject of subjects) recheckAddedSubject(ctx, query, subject, true);
    }
  }
}

function recheckAddedSubject(
  ctx: WorldContext,
  query: QueryInstance,
  entity: Entity,
  tracked: boolean
) {
  if (query.inputs) queueQueryRecheck(ctx, query.inputs, entity, tracked);
  else recheckQuery(query, entity, tracked);
}
