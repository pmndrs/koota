import { readArchetypeId } from '../archetype/row-pages';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { findRelationSources } from '../relation/targets';
import type { RelationSources } from '../relation/types';
import type { WorldContext } from '../world/types';
import { holdsEntity } from './sources';
import type { TargetShape } from './types';

/** What is read for a target nothing points at. Nothing writes it. */
const NO_SOURCES: RelationSources = Object.assign([], { revision: 0 });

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
 * Brings a shape's table of archetypes up to date when the query or the world has archetypes it
 * has not counted. Every read asks, so the test is all there is here.
 */
function readMembers(ctx: WorldContext, shape: TargetShape) {
  const nodes = shape.query.nodes!;
  if (
    shape.counting !== nodes ||
    shape.counted !== nodes.length ||
    shape.seen !== ctx.archetypes.nodes.length
  ) {
    countMembers(ctx, shape);
  }
}

/**
 * Counts the archetypes a shape has not seen. An archetype of the query is flagged by its id,
 * and one that is not and can hold a source is listed. The query's list only grows until it is
 * made again, and so does the world's, so only what is new is counted.
 */
function countMembers(ctx: WorldContext, shape: TargetShape) {
  const { query, relation } = shape;
  const graph = ctx.archetypes;
  const nodes = query.nodes!;
  const all = graph.nodes;
  if (shape.counting !== nodes || nodes.length < shape.counted || all.length < shape.seen) {
    shape.members = new Uint8Array(graph.byId.length);
    shape.counting = nodes;
    shape.counted = 0;
    shape.seen = 0;
    shape.outside = [];
  }
  if (shape.members.length < graph.byId.length) {
    const grown = new Uint8Array(graph.byId.length * 2);
    grown.set(shape.members);
    shape.members = grown;
  }
  const members = shape.members;
  for (let i = shape.counted; i < nodes.length; i++) members[nodes[i].id] = 1;
  shape.counted = nodes.length;
  // A relation stored by entity id is the one term of the query that an archetype cannot answer,
  // and every source holds it. Its sources can be in any archetype of the world.
  const filter = query.rowFilter;
  const sparse = query.sparseTerms;
  shape.byArchetype =
    filter === null ||
    (sparse.length === 1 && sparse[0] === relation && filter.forbidden.length === 0);
  const held = relation.inArchetype;
  for (let i = shape.seen; i < all.length; i++) {
    const { id } = all[i];
    if (members[id] !== 1 && (filter !== null || held[id] === true)) shape.outside.push(all[i]);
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
 * no archetype outside the query has an entity of the relation, which the marks of a relation
 * stored by entity id count. Asking them is left when they are more than the sources, since
 * testing the sources is then the shorter way to the same answer.
 */
export function takesEvery(ctx: WorldContext, shape: TargetShape, bucket: RelationSources): boolean {
  readMembers(ctx, shape);
  if (!shape.byArchetype || ctx.archetypes.leaving !== undefined) return false;
  const outside = shape.outside;
  // A relation stored in tables has no entity outside the archetypes that hold it.
  if (shape.query.rowFilter === null) return outside.length === 0;
  if (outside.length > bucket.length) return false;
  const slot = shape.relation.marks!.slot;
  for (let i = 0; i < outside.length; i++) if (outside[i].markCounts[slot] !== 0) return false;
  return true;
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
  readMembers(ctx, shape);
  for (let i = 0; i < bucket.length; i++) if (passes(ctx, shape, bucket[i])) return bucket[i];
  return undefined;
}

/** The sources that pass, written into a list from its start. */
export function gatherPassing(
  ctx: WorldContext,
  shape: TargetShape,
  bucket: RelationSources,
  into: Entity[]
): Entity[] {
  readMembers(ctx, shape);
  let length = 0;
  for (let i = 0; i < bucket.length; i++) {
    if (passes(ctx, shape, bucket[i])) into[length++] = bucket[i];
  }
  while (into.length > length) into.pop();
  return into;
}
