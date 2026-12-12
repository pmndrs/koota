import type { SparseSet } from '@koota/collections';
import type { Entity } from '../entity/types';
import { notifyQuerySubscribers } from './updates';
import type { QueryInstance } from './types';

/** Leave active readers on their starting array and apply changes to a fresh one. */
export function detachWalkedSet(query: QueryInstance) {
  query.exposed.detach();
  query.readers = 0;
}

/** Clear the live length first so an open iterator keeps its array and its replacement starts empty. */
export function clearQueryResults(query: QueryInstance) {
  query.exposed.clear();
  if (query.readers !== 0) detachWalkedSet(query);
  if (query.isTracking) query.entities.clear();
  // A cached walk can still name rows whose ids the next world will reuse.
  query.layoutCache = null;
  const bindings = query.viewBindings;
  for (let i = 0; i < bindings.length; i++) {
    const binding = bindings[i];
    binding.layout = null;
    if (binding.walkBuffers.length !== 0) binding.walkBuffers.length = 0;
  }
  // A query without a list stops reading the rows of its archetypes.
  if (query.nodes !== null) {
    query.nodes.length = 0;
    query.countedAt = -1;
  }
  query.version++;
}

/** Expired history leaves both batches without emitting a second removal event. */
export function evictEntityFromQuery(query: QueryInstance, entity: Entity) {
  if (query.readers !== 0) detachWalkedSet(query);
  if (query.entities.length !== 0) query.entities.remove(entity);
  if (query.exposed.length !== 0) query.exposed.remove(entity);
  query.version++;
}

export function addEntityToQuery(query: QueryInstance, entity: Entity) {
  // A tracking query nobody listens to keeps no set between runs. Its runs read the stamps.
  if (query.isTracking && !query.watched) return;
  // A move that adds several traits can reach the same query once for each of them.
  if (!enterQuery(query, entity)) return;
  query.version++;

  if (query.addSubscriptions !== null) {
    notifyQuerySubscribers(query, entity, true);
  }
}

export function removeEntityFromQuery(query: QueryInstance, entity: Entity) {
  const entities = query.entities;
  if (query.readers !== 0 && entities === query.exposed) {
    if (!entities.has(entity)) return;
    detachWalkedSet(query);
  }
  const held = entities.length;
  entities.remove(entity);
  if (entities.length === held) return;
  query.version++;

  if (query.removeSubscriptions !== null) {
    notifyQuerySubscribers(query, entity, false);
  }
}

/**
 * Adds to a query that can already hold the entity. The set ignores a repeated add, so an
 * unchanged length means nothing entered. Tracking queries collect every event.
 */
function enterQuery(query: QueryInstance, entity: Entity) {
  const entities = query.entities;
  const held = entities.length;
  entities.add(entity);
  return entities.length !== held || query.isTracking;
}

/** Points every live view of a tracking query at the batch it now exposes. */
export function exposeQuerySet(query: QueryInstance, set: SparseSet) {
  // Batch sets are reused, so array identity cannot identify their contents.
  query.layoutCache = null;
  query.version++;
  query.exposed = set;
  const bindings = query.viewBindings;
  for (let i = 0; i < bindings.length; i++) {
    const view = bindings[i].view;
    if (view !== null) view.source = set;
  }
}
