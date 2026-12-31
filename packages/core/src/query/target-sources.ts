import { readArchetypeId } from '../archetype/entity-rows';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { findRelationSources } from '../relation/targets';
import type { RelationSources } from '../relation/types';
import type { WorldContext } from '../world/types';
import { holdsEntity } from './sources';
import type { TargetShape } from './types';

/**
 * A query that names one target of a relation keeps no list. The relation lists the sources of
 * every target, so the query's entities are the target's sources that pass the same terms with
 * any target, read from that list each time. One shape serves every target. All that is kept
 * for a target is what was asked of it by name: a view somebody read and the subscribers of its
 * hooks.
 */

/** What is read for a target nothing points at. Nothing writes it. */
export const NO_SOURCES: RelationSources = Object.assign([], { revision: 0 });

/** The relation's list of a target's sources, when the target is the entity the list is for. */
export function readTargetSources(
  ctx: WorldContext,
  shape: TargetShape,
  target: Entity
): RelationSources {
  const bucket = findRelationSources(ctx, shape.relation, getEntityId(target));
  return bucket !== undefined && bucket.target === target ? bucket : NO_SOURCES;
}

/**
 * Brings a shape's flags of archetypes up to date when the query or the world has archetypes it
 * has not looked at. Every read asks, so the test is all there is here.
 */
export function ensureMembers(ctx: WorldContext, shape: TargetShape) {
  const nodes = shape.query.nodes!;
  if (
    shape.flaggedFrom !== nodes ||
    shape.flagged !== nodes.length ||
    shape.seen !== ctx.archetypes.nodes.length
  ) {
    flagMembers(ctx, shape);
  }
}

/**
 * Looks at the archetypes a shape has not seen. An archetype of the query is flagged by its id,
 * and one that is not is listed. The query's list only grows until it is made again, which it
 * is whenever the world's list loses an archetype, so only what is new is looked at.
 */
function flagMembers(ctx: WorldContext, shape: TargetShape) {
  const query = shape.query;
  const graph = ctx.archetypes;
  const nodes = query.nodes!;
  const all = graph.nodes;
  if (shape.flaggedFrom !== nodes) {
    shape.members = new Uint8Array(graph.byId.length);
    shape.flaggedFrom = nodes;
    shape.flagged = 0;
    shape.seen = 0;
    shape.outside = [];
  }
  shape.everyAt = -1;
  if (shape.members.length < graph.byId.length) {
    const grown = new Uint8Array(graph.byId.length * 2);
    grown.set(shape.members);
    shape.members = grown;
  }
  const members = shape.members;
  for (let i = shape.flagged; i < nodes.length; i++) members[nodes[i].id] = 1;
  shape.flagged = nodes.length;
  // A relation is stored by entity id, so it is a term of the query that an archetype cannot
  // answer, and every source holds it. An archetype answers for a source when it is the only one.
  shape.byArchetype = query.sparseTerms.length === 1;
  for (let i = shape.seen; i < all.length; i++) {
    if (members[all[i].id] !== 1) shape.outside.push(all[i]);
  }
  shape.seen = all.length;
}

/**
 * Whether a source passes the shape's query. Its archetype says so, unless the query tests a
 * trait stored by entity id, which is asked of the entity. A dying entity is still listed while
 * its queries let go of it.
 */
function passes(ctx: WorldContext, shape: TargetShape, entity: Entity): boolean {
  if (!shape.byArchetype) return holdsEntity(ctx, shape.query, entity);
  const graph = ctx.archetypes;
  return (
    shape.members[readArchetypeId(graph.rows, getEntityId(entity))] === 1 && entity !== graph.leaving
  );
}

/**
 * Whether every source of a target passes, so its list is the answer as it stands. It is when
 * no archetype outside the query has an entity of the relation, which the relation's marks
 * count. Asking them is left when they are more than the sources, since testing the sources is
 * then the shorter way to the same answer.
 */
export function takesEvery(ctx: WorldContext, shape: TargetShape, bucket: RelationSources): boolean {
  ensureMembers(ctx, shape);
  const graph = ctx.archetypes;
  if (!shape.byArchetype || graph.leaving !== undefined) return false;
  const marks = shape.relation.marks!;
  const stamp = marks.changes + graph.revision;
  if (shape.everyAt === stamp) return shape.every;
  const outside = shape.outside;
  if (outside.length > bucket.length) return false;
  const slot = marks.slot;
  let i = 0;
  while (i < outside.length && outside[i].markCounts[slot] === 0) i++;
  const every = i === outside.length;
  shape.every = every;
  shape.everyAt = stamp;
  return every;
}

/** How many sources pass. */
export function countPassing(ctx: WorldContext, shape: TargetShape, bucket: RelationSources) {
  if (takesEvery(ctx, shape, bucket)) return bucket.length;
  let count = 0;
  for (let i = 0; i < bucket.length; i++) if (passes(ctx, shape, bucket[i])) count++;
  return count;
}

/** The first source that passes. */
export function findFirstPassing(
  ctx: WorldContext,
  shape: TargetShape,
  bucket: RelationSources
): Entity | undefined {
  ensureMembers(ctx, shape);
  for (let i = 0; i < bucket.length; i++) if (passes(ctx, shape, bucket[i])) return bucket[i];
  return undefined;
}

/** The sources of a target that pass, written into a list from its start. */
export function gatherTargetSources(
  ctx: WorldContext,
  shape: TargetShape,
  target: Entity,
  into: Entity[]
): Entity[] {
  return gatherPassing(ctx, shape, readTargetSources(ctx, shape, target), into);
}

/** The sources that pass in a list of their own, which is copied at once when all of them do. */
export function copyPassing(
  ctx: WorldContext,
  shape: TargetShape,
  bucket: RelationSources
): Entity[] {
  return takesEvery(ctx, shape, bucket) ? bucket.slice() : gatherPassing(ctx, shape, bucket, []);
}

/** The sources that pass, written into a list from its start. */
export function gatherPassing(
  ctx: WorldContext,
  shape: TargetShape,
  bucket: RelationSources,
  into: Entity[]
): Entity[] {
  ensureMembers(ctx, shape);
  let length = 0;
  for (let i = 0; i < bucket.length; i++) {
    if (passes(ctx, shape, bucket[i])) into[length++] = bucket[i];
  }
  while (into.length > length) into.pop();
  return into;
}
