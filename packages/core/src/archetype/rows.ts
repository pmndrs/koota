import { getEntityId, PAGE_SIZE } from '../entity/handle';
import { growPageTable } from '../entity/page-table';
import type { Entity } from '../entity/types';
import { getColumnPage } from '../storage/stores';
import { allocateColumns, copySharedRow, growArchetypeColumns } from '../storage/table';
import type { NumericColumn } from '../storage/types';
import type { TraitInstance } from '../trait/types';
import { carryMarks, clearMarks, growMarks, swapMarks } from './marks';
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
  if (row === archetype.capacity) growArchetype(archetype, row === 0 ? 4 : row * 2);
  entities.push(entity);
  archetype.version++;
  return row;
}

/**
 * Makes room for a number of rows. Many archetypes hold a handful of entities, so the columns
 * start with room for four and double from there.
 */
function growArchetype(archetype: Archetype, capacity: number) {
  const { id, instances } = archetype;
  if (archetype.capacity === 0) {
    for (let i = 0; i < instances.length; i++) allocateColumns(instances[i], id, capacity);
  } else {
    for (let i = 0; i < instances.length; i++) {
      if (growArchetypeColumns(instances[i], id, capacity)) {
        archetype.columns.fill = undefined;
        archetype.columns.fillDefaults = undefined;
      }
    }
  }
  archetype.capacity = capacity;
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
    if (set.columns.length !== 0) set.swap(set.columns, id, last, row);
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
  if (shared.columns.columns.length !== 0) {
    if (search) copySharedRow(shared.columns, target.columns, from, old, to, row);
    else shared.columns.copy(shared.columns.columns, from, old, to, row);
  }
  removeRow(graph, source, old);
  rows[slot] = to;
  rows[slot + 1] = row;
  graph.revision++;
  return row;
}

/**
 * Moves every row of an archetype to the end of another, in order, and returns the first row
 * they take. The columns of the archetype given as shared, which both have, are copied a column
 * at a time. Marks go with the rows when the archetype they leave has any. No row stays behind,
 * so none is filled from the end.
 */
export function moveRows(
  graph: ArchetypeGraph,
  source: Archetype,
  target: Archetype,
  shared: Archetype
): number {
  const { id: from, entities } = source;
  const count = entities.length;
  const to = target.id;
  const arrived = target.entities;
  const first = arrived.length;
  if (first + count > target.capacity) {
    let capacity = target.capacity === 0 ? 4 : target.capacity;
    while (capacity < first + count) capacity *= 2;
    growArchetype(target, capacity);
  }
  const pages = graph.rows;
  for (let i = 0; i < count; i++) {
    const entity = entities[i];
    const eid = getEntityId(entity);
    const rows = pages[eid >>> 10];
    const slot = (eid & 1023) << 1;
    rows[slot] = to;
    rows[slot + 1] = first + i;
    arrived.push(entity);
  }
  if (source.markCount !== 0) {
    for (let i = 0; i < count; i++) carryMarks(source, i, target, first + i);
    clearMarks(source);
  }
  const { columns, strides } = shared.columns;
  for (let k = 0; k < columns.length; k++) {
    const read = columns[k][from];
    const write = columns[k][to];
    const stride = strides[k];
    const length = count * stride;
    const start = first * stride;
    // A typed column is copied as one block.
    if (!Array.isArray(read)) (write as NumericColumn).set(read.subarray(0, length), start);
    else for (let i = 0; i < length; i++) write[start + i] = read[i];
  }
  // The rows left behind let go of what they held.
  const { clears, clearStores } = source.columns;
  for (let i = 0; i < clears.length; i++) {
    const clear = clears[i];
    const store = clearStores[i];
    for (let row = 0; row < count; row++) clear(from, row, store);
  }
  entities.length = 0;
  source.version++;
  target.version++;
  graph.revision++;
  return first;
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
 * Lets go of every row of an archetype at once, for entities that are destroyed together. Each
 * entity loses its record of where it is, the values the rows held are let go and no mark stays.
 */
export function releaseRows(graph: ArchetypeGraph, archetype: Archetype) {
  const { id, entities } = archetype;
  const count = entities.length;
  if (count === 0) return;
  const pages = graph.rows;
  for (let i = 0; i < count; i++) {
    const eid = getEntityId(entities[i]);
    const rows = pages[eid >>> 10];
    const slot = (eid & 1023) << 1;
    rows[slot] = 0;
    rows[slot + 1] = 0;
  }
  const { clears, clearStores } = archetype.columns;
  for (let i = 0; i < clears.length; i++) {
    const clear = clears[i];
    const store = clearStores[i];
    for (let row = 0; row < count; row++) clear(id, row, store);
  }
  if (archetype.markCount !== 0) clearMarks(archetype);
  entities.length = 0;
  archetype.version++;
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

/** Group the rows of entities by the archetype that holds them, in the order each is first met. */
export function groupRows(
  graph: ArchetypeGraph,
  entities: readonly Entity[],
  length: number
): RowGroup[] {
  const byArchetype: (RowGroup | undefined)[] = [];
  const groups: RowGroup[] = [];
  for (let i = 0; i < length; i++) {
    const eid = getEntityId(entities[i]);
    const archetype = readArchetypeId(graph.rows, eid);
    let group = byArchetype[archetype];
    if (group === undefined) {
      group = byArchetype[archetype] = { archetype, rows: [] };
      groups.push(group);
    }
    group.rows.push(getRow(graph, eid));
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
