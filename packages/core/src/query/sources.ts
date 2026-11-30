import { compileMarkReaders, ensureMarks } from '../archetype/marks';
import { appendArchetypeEntities } from '../archetype/rows';
import type { MarkReaders, MarkTest } from '../archetype/types';
import { isEntityAlive } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import type { TraitInstance } from '../trait/types';
import type { EntitySource } from '../view/types';
import type { WorldContext } from '../world/types';
import { joinArchetypes, stampArchetypes } from './archetypes';
import { matchesQuery } from './matching';
import type { QueryInstance } from './types';

/**
 * A query that only tests which traits an entity holds keeps no list. Every entity has a row, so
 * its entities are found in one way: they are rows of the archetypes that pass its terms on
 * table traits, and its terms on traits stored by entity id say which of those rows. An
 * archetype marks the rows that hold such a trait, and the query names the marks a row must
 * have, must lack and must have one of. A query with no such term takes every row.
 */
export function findQuerySource(ctx: WorldContext, query: QueryInstance) {
  const masks = query.masks;
  const instances = query.traitInstances;
  const table: number[] = [];
  const sparse: TraitInstance[] = [];
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    if (instance.splits) {
      table[instance.generationId] = (table[instance.generationId] ?? 0) | instance.bitflag;
    } else if (!sparse.includes(instance)) sparse.push(instance);
  }
  // An alternative stored by entity id can stand in for the ones an archetype lacks, so the
  // alternatives are then left to the rows.
  let rowsDecide = false;
  for (let i = 0; i < masks.length; i += 4) {
    if ((masks[i + 3] & ~(table[masks[i]] ?? 0)) !== 0) rowsDecide = true;
  }
  const rowMasks: number[] = [];
  for (let i = 0; i < masks.length; i += 4) {
    const bits = table[masks[i]] ?? 0;
    rowMasks.push(
      masks[i],
      masks[i + 1] & bits,
      masks[i + 2] & bits,
      rowsDecide ? 0 : masks[i + 3] & bits
    );
  }
  query.rowMasks = rowMasks;
  query.sparseTerms = sparse;
  query.nodes = [];
  query.rowFilter = markTerms(ctx, masks, table, sparse, rowsDecide);
  joinArchetypes(ctx, query);
}

/**
 * The test a walk of rows makes for a query's traits stored by entity id. Each of them is
 * marked row by row from here on, and the test names the marks a row must have, must lack and
 * must have one of. Null when the query has no such term.
 */
function markTerms(
  ctx: WorldContext,
  masks: number[],
  table: number[],
  sparse: TraitInstance[],
  rowsDecide: boolean
): MarkTest | null {
  const test: MarkTest = { required: [], forbidden: [], either: [], eitherTables: [] };
  for (let i = 0; i < sparse.length; i++) {
    const instance = sparse[i];
    for (let m = 0; m < masks.length; m += 4) {
      if (masks[m] !== instance.generationId) continue;
      const list =
        (masks[m + 1] & instance.bitflag) !== 0
          ? test.required
          : (masks[m + 2] & instance.bitflag) !== 0
            ? test.forbidden
            : (masks[m + 3] & instance.bitflag) !== 0
              ? test.either
              : undefined;
      if (list !== undefined) list.push(ensureMarks(ctx.archetypes, instance));
    }
  }
  // A table trait among the alternatives passes every row of an archetype that holds it.
  for (let m = 0; rowsDecide && m < masks.length; m += 4) {
    const bits = masks[m + 3] & (table[masks[m]] ?? 0);
    if (bits !== 0) test.eitherTables.push(masks[m], bits);
  }
  const terms = test.required.length + test.forbidden.length + test.either.length;
  return terms === 0 ? null : test;
}

/** Whether a query's masks require a trait. */
export function requiresTrait(masks: number[], instance: TraitInstance): boolean {
  for (let i = 0; i < masks.length; i += 4) {
    if (masks[i] === instance.generationId) return (masks[i + 1] & instance.bitflag) !== 0;
  }
  return false;
}

/**
 * A number that changes whenever the query's entities may have. For a query with a list it is
 * the version. For any other it adds up counts that only rise: the rows that came and went in
 * its archetypes and the entities that gained or lost a trait it tests by entity id.
 */
export function stampMembership(query: QueryInstance): number {
  if (query.listed) return query.version;
  let stamp = stampArchetypes(query.nodes!);
  const sparse = query.sparseTerms;
  for (let i = 0; i < sparse.length; i++) stamp += sparse[i].membership;
  return stamp;
}

/**
 * The query's entities as one sequence, for a reader that needs one. It is gathered from the
 * rows again when the stamp says they may have changed. A reader that still holds the old
 * sequence keeps it.
 */
export function flattenQuery(query: QueryInstance): EntitySource {
  const flat = query.flat!;
  const stamp = stampMembership(query);
  if (stamp === query.stamp) return flat;
  query.stamp = stamp;
  if (query.readers !== 0 || query.iterating !== 0) {
    flat.dense = [];
    query.readers = 0;
  }
  const ctx = query.ctx;
  const graph = ctx.archetypes;
  const dense = flat.dense as Entity[];
  const nodes = query.nodes!;
  let length = 0;
  if (query.rowFilter !== null) length = readMarkedRows(query).append(ctx, nodes, dense);
  else {
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].entities.length === 0) continue;
      length = appendArchetypeEntities(graph, nodes[i], dense, length);
    }
  }
  flat.length = length;
  // A watched query changes its version as entities enter and leave it.
  if (!query.watched) query.version++;
  return flat;
}

/** The readers of a query's marked rows. They are compiled from its test the first time. */
export function readMarkedRows(query: QueryInstance): MarkReaders {
  return (query.rowReaders ??= compileMarkReaders(query.rowFilter!));
}

/**
 * How many rows pass the query's test. The count is kept until the stamp says the rows may have
 * changed, so reading it again costs nothing.
 */
export function countMarkedRows(query: QueryInstance): number {
  const stamp = stampMembership(query);
  if (query.countedAt !== stamp) {
    query.counted = readMarkedRows(query).count(query.ctx, query.nodes!);
    query.countedAt = stamp;
  }
  return query.counted;
}

/** The entities of a query as a sequence, whether it keeps one or gathers it. */
export function readQueryEntities(query: QueryInstance): EntitySource {
  return query.listed ? query.exposed : flattenQuery(query);
}

/** The query's version, brought up to date for a query whose version follows its readers. */
export function readQueryVersion(query: QueryInstance): number {
  if (!query.listed && !query.watched) flattenQuery(query);
  return query.version;
}

/** Whether a living entity is in the query now. */
export function holdsEntity(ctx: WorldContext, query: QueryInstance, entity: Entity): boolean {
  if (query.listed) return query.entities.has(entity);
  return (
    entity !== ctx.archetypes.leaving &&
    isEntityAlive(ctx.entityIndex, entity) &&
    matchesQuery(ctx, query, entity)
  );
}
