import { compileMarkReaders, ensureMarks } from '../archetype/marks';
import { appendArchetypeEntities } from '../archetype/rows';
import type { Archetype, MarkReaders, MarkTest } from '../archetype/types';
import { isEntityAlive } from '../entity/entity-index';
import type { Entity } from '../entity/types';
import type { TraitInstance } from '../trait/types';
import type { EntitySource } from '../view/types';
import type { WorldContext } from '../world/types';
import {
  countArchetypeRows,
  joinArchetypes,
  releaseQueryTables,
  retireQueryLookups,
  stampArchetypes,
} from './archetypes';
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
  // A source found again gives stamps above every one the last source gave, so nothing kept at
  // an earlier stamp is taken for current.
  const last = query.nodes === null ? -1 : stampMembership(query);
  query.rowMasks = rowMasks;
  query.sparseTerms = sparse;
  query.nodes = [];
  // The offsets of its tables are counted over the archetypes it had.
  query.tableHandles = null;
  // The count is kept against the graph's revision or the query's stamp, by whether the rows are
  // tested. A source found again may be of the other kind, so the count is made again.
  query.countedAt = -1;
  // The same test keeps its identity, so a walk compiled around it stands.
  const filter = markTerms(ctx, masks, table, sparse, rowsDecide);
  if (!sameMarkTest(query.rowFilter, filter)) {
    query.rowFilter = filter;
    query.rowReaders = null;
  }
  joinArchetypes(ctx, query);
  query.stampBase = 0;
  query.stampBase = last + 1 - stampMembership(query);
}

/**
 * Follows a trait that has changed storage in a world. A trait that leaves the tables takes
 * archetypes with it and is tested by marks from then on, and one that comes back is tested by
 * archetype again. So every query that keeps no list finds its source again, what a selection
 * kept by the id of a retired archetype is let go, and a lookup that read the trait is retired.
 */
export function relocateQueries(ctx: WorldContext, retired: Archetype[]) {
  const queries = ctx.unlistedQueries.slice();
  ctx.unlistedQueries.length = 0;
  for (let i = 0; i < queries.length; i++) findQuerySource(ctx, queries[i]);
  releaseQueryTables(ctx, retired);
  retireQueryLookups(ctx);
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
      // A trait can be named by more than one kind of term. One that is both required and
      // forbidden is tested for both, so the query matches nothing.
      const bit = instance.bitflag;
      if (((masks[m + 1] | masks[m + 2] | masks[m + 3]) & bit) === 0) continue;
      const marks = ensureMarks(ctx.archetypes, instance);
      if ((masks[m + 1] & bit) !== 0) test.required.push(marks);
      if ((masks[m + 2] & bit) !== 0) test.forbidden.push(marks);
      if ((masks[m + 3] & bit) !== 0) test.either.push(marks);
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

function sameMarkTest(a: MarkTest | null, b: MarkTest | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    String(a.required) === String(b.required) &&
    String(a.forbidden) === String(b.forbidden) &&
    String(a.either) === String(b.either) &&
    String(a.eitherTables) === String(b.eitherTables)
  );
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
 * its archetypes and the entities that gained or lost a trait it tests by entity id. The base
 * carries it on from the last stamp of the source the query had before a trait changed storage.
 */
export function stampMembership(query: QueryInstance): number {
  if (query.listed) return query.version;
  let stamp = query.stampBase + stampArchetypes(query.nodes!);
  const sparse = query.sparseTerms;
  for (let i = 0; i < sparse.length; i++) stamp += sparse[i].membership;
  return stamp;
}

/**
 * The query's entities as a list, gathered from its rows. Whoever asks owns the list, and the
 * query keeps none. A caller may hand over a list of its own to be filled again. The list is made as long as it will be, so the writes never extend it. A
 * write that may extend an array is several times slower for V8 than one that stays inside it.
 */
export function gatherQuery(query: QueryInstance, into?: Entity[]): Entity[] {
  const ctx = query.ctx;
  const graph = ctx.archetypes;
  const nodes = query.nodes!;
  if (query.rowFilter !== null) {
    const count = countMarkedRows(query);
    // A list handed over is made the right length and filled again, which keeps it packed.
    const out = into ?? new Array<Entity>(count);
    for (let i = out.length; i < count; i++) out.push(0 as Entity);
    const length = readMarkedRows(query).append(ctx, nodes, out);
    // A dying entity whose row still waits was counted and left out.
    if (length !== out.length) out.length = length;
    return out;
  }
  if (into !== undefined) {
    let length = 0;
    for (let i = 0; i < nodes.length; i++) {
      const members = nodes[i].entities;
      const n = members.length;
      if (n === 0) continue;
      if (graph.leaving === undefined) {
        for (let j = 0; j < n; j++) into[length++] = members[j];
      } else {
        length = appendArchetypeEntities(graph, nodes[i], into, length);
      }
    }
    while (into.length > length) into.pop();
    return into;
  }
  // Rows that are all matches are whole lists already. With no entity dying they are copied as
  // blocks, which is several times faster than entity by entity and leaves a packed array.
  if (graph.leaving === undefined) {
    let first: readonly Entity[] | undefined;
    let rest: (readonly Entity[])[] | undefined;
    for (let i = 0; i < nodes.length; i++) {
      const entities = nodes[i].entities;
      if (entities.length === 0) continue;
      if (first === undefined) first = entities;
      else (rest ??= []).push(entities);
    }
    if (first === undefined) return [];
    return rest === undefined ? first.slice() : first.concat(...rest);
  }
  const out = new Array<Entity>(countArchetypeRows(nodes));
  let length = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].entities.length === 0) continue;
    length = appendArchetypeEntities(graph, nodes[i], out, length);
  }
  if (length !== out.length) out.length = length;
  return out;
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

/** The entities of a query as a sequence: its own list when it keeps one, or a new one. */
export function readQueryEntities(query: QueryInstance): EntitySource {
  if (query.listed) return query.exposed;
  const dense = gatherQuery(query);
  return { dense, length: dense.length };
}

/**
 * The query's version. A query that keeps no list and has no hook is not told of changes, so its
 * version moves here, when its stamp says its entities may have changed since the last read. One
 * with a hook is told by its events. A write tells its queries one after another, so a callback
 * can read a query its write has yet to tell, and inside a write the stamp is asked as well.
 */
export function readQueryVersion(query: QueryInstance): number {
  if (!query.listed && (!query.watched || query.ctx.deferDepth !== 0)) {
    const stamp = stampMembership(query);
    if (stamp !== query.stamp) {
      query.stamp = stamp;
      query.version++;
    }
  }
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
