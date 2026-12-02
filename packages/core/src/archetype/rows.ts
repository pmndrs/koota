import type { ColumnCarry } from '../storage/types';
import { getEntityId, PAGE_SIZE } from '../entity/handle';
import { growPageTable } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { getColumnPage } from '../storage/stores';
import { allocateColumns, copySharedRow, growArchetypeColumns } from '../storage/table';
import type { TraitInstance } from '../trait/types';
import { carryMarks, growMarks, swapMarks } from './marks';
import { readArchetypeId, readRow } from './row-pages';
import { EMPTY_ROW_PAGE } from './space';
import type { Archetype, ArchetypeGraph, RowGroup } from './types';

/**
 * An entity's row is the one record of where it is. It names an archetype, which says which
 * table traits the entity holds, and a row there, which indexes the column of each of them. Rows
 * of an archetype stay adjacent: a new row goes at the end and the last row fills one that is
 * vacated.
 */

/** Covers the entity pages a world has leased, so reading a row needs no check. */
export function growRowPages(graph: ArchetypeGraph, pageLimit: number) {
  growPageTable(graph.rows, pageLimit, EMPTY_ROW_PAGE);
}

/**
 * A new entity has no row yet. This makes the page its row goes on writable, so placing and
 * moving a row write it with no check.
 */
export /* @inline */ function placeEntity(graph: ArchetypeGraph, entity: Entity) {
  if (graph.rows[getEntityId(entity) >>> 10] === EMPTY_ROW_PAGE) addRowPage(graph, entity);
}

/** Exported so the inline check above can expand in other modules. */
export function addRowPage(graph: ArchetypeGraph, entity: Entity) {
  graph.rows[getEntityId(entity) >>> 10] = new Uint32Array(PAGE_SIZE * 2);
}

/** The archetype an entity is in. A dying entity reads as the one its row still waits in. */
export /* @inline */ function getArchetype(graph: ArchetypeGraph, entity: Entity): Archetype {
  return graph.byId[readArchetypeId(graph.rows, getEntityId(entity))];
}

/**
 * The table traits an entity holds, as the words of its archetype, for matching it against a
 * query. A dying entity is in no query, so it holds none here while its row waits. Id 0, the
 * archetype of no entity, answers for it.
 */
export /* @inline @pure */ function getMatchWords(graph: ArchetypeGraph, eid: number): number[] {
  return graph.byId[eid === graph.leavingId ? 0 : readArchetypeId(graph.rows, eid)].words;
}

/** The row an entity has in its archetype. */
export /* @inline @pure */ function getRow(graph: ArchetypeGraph, eid: number): number {
  return readRow(graph.rows, eid);
}

function appendRow(archetype: Archetype, entity: Entity): number {
  const entities = archetype.entities;
  const row = entities.length;
  // A new row almost always has room. Growing the columns is the rare case and a call.
  if (row === archetype.capacity) growArchetype(archetype);
  entities.push(entity);
  archetype.version++;
  return row;
}

/**
 * Makes room for more rows. Many archetypes hold a handful of entities, so the columns start with
 * room for sixteen and double from there. A column keeps its identity as it grows.
 */
function growArchetype(archetype: Archetype) {
  const { id, instances } = archetype;
  if (archetype.capacity === 0) {
    archetype.capacity = 16;
    for (let i = 0; i < instances.length; i++) allocateColumns(instances[i], id, 16);
  } else {
    archetype.capacity *= 2;
    for (let i = 0; i < instances.length; i++) {
      growArchetypeColumns(instances[i], id, archetype.capacity);
    }
  }
  if (archetype.marks.length !== 0) growMarks(archetype);
}

/** The last row of the archetype fills the vacated one, so its rows stay adjacent. */
function removeRow(graph: ArchetypeGraph, archetype: Archetype, row: number) {
  const entities = archetype.entities;
  const moved = entities.pop()!;
  const last = entities.length;
  const id = archetype.id;
  const set = archetype.columns;
  if (row !== last) {
    entities[row] = moved;
    const eid = getEntityId(moved);
    graph.rows[eid >>> 10][((eid & 1023) << 1) + 1] = row;
    set.copy(set.columns, id, last, id, row);
  }
  const { clears, clearStores } = set;
  for (let i = 0; i < clears.length; i++) clears[i](id, last, clearStores[i]);
  if (archetype.markCount !== 0) swapMarks(archetype, row, last);
  archetype.version++;
}

/**
 * Gives a new entity its first row, in the archetype given, and returns the row. It holds no
 * trait yet, so the row has no marks.
 */
export function placeRow(
  graph: ArchetypeGraph,
  archetype: Archetype,
  entity: Entity,
  eid: number
): number {
  const row = appendRow(archetype, entity);
  const rows = graph.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  rows[slot] = archetype.id;
  rows[slot + 1] = row;
  graph.revision++;
  return row;
}

/**
 * Moves an entity's row to another archetype and returns its new row. Every entity has a row and
 * every archetype has an id, so there is always a row to leave and one to take. The columns both
 * archetypes have are copied across. They are the columns of the archetype given as shared, or
 * those among them the target also has when the caller asks for a search. Marks go with the row
 * when the archetype it leaves has any.
 */
export function moveRow(
  graph: ArchetypeGraph,
  entity: Entity,
  eid: number,
  target: Archetype,
  shared: Archetype,
  search: boolean
): number {
  const rows = graph.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const from = rows[slot];
  const old = rows[slot + 1];
  const to = target.id;
  const source = graph.byId[from];
  const row = appendRow(target, entity);
  if (source.markCount !== 0) carryMarks(source, old, target, row);
  if (search) copySharedRow(shared.columns, target.columns, from, old, to, row);
  else shared.columns.copy(shared.columns.columns, from, old, to, row);
  removeRow(graph, source, old);
  rows[slot] = to;
  rows[slot + 1] = row;
  graph.revision++;
  return row;
}

/**
 * The same move, where each carry also copies a column of the row the entity leaves into one of
 * the row it takes, before the old row is given up. A remnant takes its trait's value this way.
 */
export function moveRowCarrying(
  graph: ArchetypeGraph,
  entity: Entity,
  eid: number,
  target: Archetype,
  shared: Archetype,
  carries: readonly ColumnCarry[]
): number {
  const rows = graph.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  const from = rows[slot];
  const old = rows[slot + 1];
  const to = target.id;
  const source = graph.byId[from];
  const row = appendRow(target, entity);
  if (source.markCount !== 0) carryMarks(source, old, target, row);
  shared.columns.copy(shared.columns.columns, from, old, to, row);
  for (let i = 0; i < carries.length; i++) carries[i](from, old, to, row);
  removeRow(graph, source, old);
  rows[slot] = to;
  rows[slot + 1] = row;
  graph.revision++;
  return row;
}

/**
 * A dying entity is in no query from here on, while it keeps its row for now. Its archetype is
 * told, since nothing lists the entity.
 */
export function holdDyingRow(graph: ArchetypeGraph, entity: Entity) {
  const archetype = getArchetype(graph, entity);
  graph.leaving = entity;
  graph.leavingId = getEntityId(entity);
  archetype.version++;
  graph.revision++;
}

/** A destroyed entity gives up its row and is no longer the one that is leaving. */
export function releaseRow(graph: ArchetypeGraph, eid: number) {
  if (graph.leavingId !== -1) {
    graph.leaving = undefined;
    graph.leavingId = -1;
  }
  const rows = graph.rows[eid >>> 10];
  const slot = (eid & 1023) << 1;
  if (rows[slot] === 0) return;
  removeRow(graph, graph.byId[rows[slot]], rows[slot + 1]);
  rows[slot] = 0;
  rows[slot + 1] = 0;
  graph.revision++;
}

/**
 * Gives up the rows of several entities at once. An archetype that loses every row it has is
 * emptied where it stands: each row is cleared and none is moved into another's place. Any other
 * gives up its rows one by one.
 */
export function releaseRows(graph: ArchetypeGraph, eids: readonly number[]) {
  const counts = new Map<Archetype, number>();
  for (let i = 0; i < eids.length; i++) {
    const archetype = graph.byId[readArchetypeId(graph.rows, eids[i])];
    counts.set(archetype, (counts.get(archetype) ?? 0) + 1);
  }
  for (const [archetype, count] of counts) {
    if (count !== archetype.entities.length || archetype.markCount !== 0) continue;
    const { id, columns } = archetype;
    const { clears, clearStores } = columns;
    for (let row = 0; row < count; row++) {
      for (let i = 0; i < clears.length; i++) clears[i](id, row, clearStores[i]);
    }
    archetype.entities.length = 0;
    archetype.version++;
  }
  for (let i = 0; i < eids.length; i++) {
    const eid = eids[i];
    const rows = graph.rows[eid >>> 10];
    const slot = (eid & 1023) << 1;
    if (graph.byId[rows[slot]].entities.length === 0) {
      rows[slot] = 0;
      rows[slot + 1] = 0;
    } else releaseRow(graph, eid);
  }
  graph.revision++;
}

/** Whether the row that waits for a dying entity is in the archetype. */
export function holdsDyingRow(graph: ArchetypeGraph, archetype: Archetype): boolean {
  const leaving = graph.leaving;
  return leaving !== undefined && getArchetype(graph, leaving) === archetype;
}

/**
 * A table trait's columns for the rows of an archetype. An archetype that lacks the trait reads
 * the column at id 0, whose single row stands in.
 */
export function getArchetypeColumns(instance: TraitInstance, id: number) {
  return getColumnPage(instance, instance.inArchetype[id] ? id : 0);
}

/**
 * Group entities by the archetype that holds their row, in the order each archetype is first
 * met, and by their entity page as well when asked.
 */
export function groupRows(
  graph: ArchetypeGraph,
  entities: readonly Entity[],
  length: number,
  byPage: boolean
): RowGroup[] {
  const buckets: (RowGroup[] | undefined)[] = [];
  const groups: RowGroup[] = [];
  for (let i = 0; i < length; i++) {
    const entity = entities[i];
    const eid = getEntityId(entity);
    const archetype = readArchetypeId(graph.rows, eid);
    const bucket = (buckets[byPage ? eid >>> 10 : 0] ??= []);
    let group = bucket[archetype];
    if (group === undefined) {
      group = bucket[archetype] = { archetype, page: eid >>> 10, entities: [], rows: [], ids: [] };
      groups.push(group);
    }
    group.entities.push(entity);
    group.rows.push(getRow(graph, eid));
    if (byPage) group.ids.push(eid & 1023);
  }
  return groups;
}

/**
 * Adds the runs of an archetype cut around the row of the dying entity, which waits in it. A run
 * is the archetype's id, the first row and the count of entities up to its end. Returns the new
 * entity count. No row that stays in is read.
 */
export function appendArchetypeRunsAround(
  graph: ArchetypeGraph,
  archetype: Archetype,
  leaving: Entity,
  runs: number[],
  end: number
): number {
  const cut = getRow(graph, getEntityId(leaving));
  const { id, entities } = archetype;
  if (cut > 0) {
    end += cut;
    runs.push(id, 0, end);
  }
  if (cut + 1 < entities.length) {
    end += entities.length - cut - 1;
    runs.push(id, cut + 1, end);
  }
  return end;
}

/**
 * Adds an archetype's entities to a list from index n and returns the new n, leaving out a dying
 * entity whose row still waits. It is for the rare gather made while an entity is dying. Any
 * other copies the archetype's list whole.
 */
export function appendArchetypeEntities(
  graph: ArchetypeGraph,
  archetype: Archetype,
  out: Entity[],
  n: number
): number {
  const leaving = graph.leaving;
  const entities = archetype.entities;
  for (let i = 0; i < entities.length; i++) if (entities[i] !== leaving) out[n++] = entities[i];
  return n;
}

/**
 * Adds an archetype's entity list to the lists given, with its length, at index n, and returns
 * the new n. An archetype that holds a dying entity's row is given as a copy without it.
 */
export function appendArchetypeLists(
  graph: ArchetypeGraph,
  archetype: Archetype,
  lists: (readonly Entity[])[],
  lengths: number[],
  n: number
): number {
  const leaving = graph.leaving;
  let entities = archetype.entities;
  if (leaving !== undefined && holdsDyingRow(graph, archetype)) {
    entities = entities.filter((entity) => entity !== leaving);
  }
  if (entities.length === 0) return n;
  lists[n] = entities;
  lengths[n++] = entities.length;
  return n;
}

/** The first entity of an archetype that is not dying. */
export function findArchetypeEntity(graph: ArchetypeGraph, archetype: Archetype): Entity | undefined {
  const leaving = graph.leaving;
  const entities = archetype.entities;
  for (let i = 0; i < entities.length; i++) if (entities[i] !== leaving) return entities[i];
  return undefined;
}
