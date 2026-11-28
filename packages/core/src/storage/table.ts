import { deferCommand } from '../command/buffer';
import { getEntityId, PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { ConfigurableTrait, Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { $internal } from '../internal';
import { createInitializer, createSchemaAccessors } from './accessors';
import { isRequired } from './schema';
import { createClearFunction, createColumn, createCopyFunction, getColumnPage } from './stores';
import type { RowGroup, Schema, StoreType, Table, TableAccessors, TableStorage } from './types';

/**
 * Accessors for a trait stored in tables. Each takes an entity id and finds the entity's row,
 * which every table trait it holds shares. Adding or removing the trait moves the row to another
 * table, and the value of a removed trait is not kept.
 */
export function createTableAccessors(schema: Schema, type: StoreType, id: number): TableAccessors {
  const { add, get, getInto, set, cursor } = createSchemaAccessors(schema, type);
  const initialize = createInitializer(schema);
  // Scalar defaults run no user code and nothing in them can throw, so they need no record first.
  const direct =
    type === 'soa' &&
    Object.values(schema).every(
      (field) => typeof field !== 'function' && !Array.isArray(field) && !isRequired(field)
    );
  return {
    add(ctx, eid, store, value) {
      // User factories may throw or spawn, so anything else is finished before taking a row.
      const record =
        direct && (value === undefined || typeof value === 'object') ? value : initialize(value);
      const storage = ctx.tables!;
      const instance = ctx.traitInstances[id]!;
      const address =
        storage.moving === eid && claimRow(storage, instance)
          ? storage.rows[eid >>> 10][eid & 1023] - 1
          : moveRow(ctx, eid, instance, true);
      if (type === 'aos') (store as unknown[][])[address >>> 10][address & 1023] = record;
      else if (type === 'soa') add(ctx, address, store, record);
    },
    get: (ctx, eid, store) => get(ctx, getRowAddress(ctx.tables!, eid), store),
    getInto: (ctx, eid, store, out) => getInto(ctx, getRowAddress(ctx.tables!, eid), store, out),
    set: (ctx, eid, store, value) => set(ctx, getRowAddress(ctx.tables!, eid), store, value),
    remove: (ctx, eid) => removeRowTrait(ctx, eid, id),
    cursor,
    onRegister(ctx, instance) {
      ctx.tables ??= createTableStorage();
      // Chunk 0 gives a walk rows to bind for an entity that lacks the trait.
      allocateChunk(instance, 0);
    },
    rowAccessors: { copy: createCopyFunction(schema), clear: createClearFunction(schema) },
  };
}

/** A dying entity sheds the trait and keeps its row. Any other removal moves the row at once. */
function removeRowTrait(ctx: WorldContext, eid: number, id: number) {
  const dying = ctx.destroying;
  const instance = ctx.traitInstances[id]!;
  if (dying !== undefined && getEntityId(dying) === eid) shedRow(ctx, eid, instance);
  else moveRow(ctx, eid, instance, false);
}

function createTableStorage(): TableStorage {
  const origin = createTable([]);
  return {
    tables: new Map([['', origin]]),
    rows: [],
    chunks: [undefined],
    origin,
    moving: -1,
    unheld: [],
    version: 0,
  };
}

function createTable(traits: TraitInstance[]): Table {
  const accessors = traits.map((member) => member.trait[$internal].rowAccessors!);
  return { traits, accessors, edges: new Map(), chunks: [], length: 0 };
}

function findNeighbor(storage: TableStorage, from: Table, changed: TraitInstance, add: boolean) {
  let next = from.edges.get(changed);
  if (next) return next;
  const traits = add
    ? [...from.traits, changed].sort((a, b) => a.trait.id - b.trait.id)
    : from.traits.filter((member) => member !== changed);
  const key = traits.map((member) => member.trait.id).join(',');
  next = storage.tables.get(key);
  if (!next) storage.tables.set(key, (next = createTable(traits)));
  next.edges.set(changed, from);
  from.edges.set(changed, next);
  return next;
}

function allocateChunk(instance: TraitInstance, chunk: number) {
  const store = instance.store;
  if (Array.isArray(store)) store[chunk] = [];
  else
    for (const key in store)
      store[key][chunk] = createColumn((instance.schema as Record<string, unknown>)[key]);
}

/** The address of an entity's row, or -1 when it holds no table trait. */
function getRowAddress(storage: TableStorage, eid: number): number {
  return (storage.rows[eid >>> 10]?.[eid & 1023] ?? 0) - 1;
}

/** The entities of a chunk in row order. This is the table's own list and grows with it. */
export function getChunkEntities(storage: TableStorage, chunk: number): Entity[] {
  return storage.chunks[chunk]!.entities;
}

/** A table trait's columns for the rows of a chunk. A chunk whose table lacks the trait reads chunk 0. */
export function getChunkColumns(storage: TableStorage, instance: TraitInstance, chunk: number) {
  const held = storage.chunks[chunk]?.table.traits;
  return getColumnPage(instance, held === undefined || held.includes(instance) ? chunk : 0);
}

/**
 * Group entities by the chunk that holds their row, in the order each chunk is first met, and by
 * their entity page as well when asked. An entity without a row counts as the first row of chunk 0.
 */
export function groupRows(
  storage: TableStorage,
  entities: readonly Entity[],
  length: number,
  byPage: boolean
): RowGroup[] {
  const buckets: (RowGroup[] | undefined)[] = [];
  const groups: RowGroup[] = [];
  for (let i = 0; i < length; i++) {
    const entity = entities[i];
    const eid = getEntityId(entity);
    const address = Math.max(0, getRowAddress(storage, eid));
    const chunk = address >>> 10;
    const bucket = (buckets[byPage ? eid >>> 10 : 0] ??= []);
    let group = bucket[chunk];
    if (group === undefined) {
      group = bucket[chunk] = { chunk, page: eid >>> 10, entities: [], rows: [], ids: [] };
      groups.push(group);
    }
    group.entities.push(entity);
    group.rows.push(address & 1023);
    if (byPage) group.ids.push(eid & 1023);
  }
  return groups;
}

function appendRow(storage: TableStorage, table: Table, entity: Entity): number {
  let chunk = table.chunks[table.length >>> 10];
  if (chunk === undefined) {
    chunk = { id: storage.chunks.length, table, entities: [] };
    storage.chunks.push(chunk);
    table.chunks.push(chunk);
    for (const member of table.traits) allocateChunk(member, chunk.id);
  }
  chunk.entities.push(entity);
  return chunk.id * PAGE_SIZE + (table.length++ & 1023);
}

/** The last row of the table fills the vacated one, so its rows stay adjacent. */
function removeRow(storage: TableStorage, address: number) {
  const chunk = storage.chunks[address >>> 10]!;
  const table = chunk.table;
  const last = --table.length;
  const lastChunk = table.chunks[last >>> 10];
  const moved = lastChunk.entities.pop()!;
  const tail = lastChunk.id * PAGE_SIZE + (last & 1023);
  if (tail !== address) {
    chunk.entities[address & 1023] = moved;
    const eid = getEntityId(moved);
    storage.rows[eid >>> 10][eid & 1023] = address + 1;
  }
  const { traits, accessors } = table;
  for (let i = 0; i < traits.length; i++) {
    const { copy, clear } = accessors[i];
    const store = traits[i].store;
    if (tail !== address) copy?.(store, tail, address);
    clear?.(tail, store);
  }
}

/**
 * Place a new entity's row in the table of every table trait it is about to receive. The adds
 * that follow claim the row and write in place, so the row is placed once however many there are.
 * Returns false when the adds must move the row themselves. The caller defers the release of a
 * reserved row when its adds end.
 */
export function reserveRow(ctx: WorldContext, entity: Entity, traits: ConfigurableTrait[]) {
  const storage = ctx.tables!;
  // One row is in transit at a time. Its own spawn or destroy finishes it and nothing else does.
  if (storage.moving !== -1) return false;
  const unheld = storage.unheld;
  let table = storage.origin;
  for (let i = 0; i < traits.length; i++) {
    const config = traits[i];
    const trait = typeof config === 'function' ? config : Array.isArray(config) ? config[0] : null;
    if (trait === null || (trait as Trait).storage !== 'table') continue;
    const instance = ctx.traitInstances[(trait as Trait).id];
    // A trait this world has not registered yet has no table to reserve in.
    if (instance === undefined) {
      while (unheld.length !== 0) unheld.pop();
      return false;
    }
    if (unheld.includes(instance)) continue;
    table = findNeighbor(storage, table, instance, true);
    unheld.push(instance);
  }
  if (unheld.length < 2) {
    // One trait moves the row once either way.
    if (unheld.length === 1) unheld.pop();
    return false;
  }
  const eid = getEntityId(entity);
  const rows = (storage.rows[eid >>> 10] ??= new Uint32Array(PAGE_SIZE));
  rows[eid & 1023] = appendRow(storage, table, entity) + 1;
  storage.moving = eid;
  storage.version++;
  return true;
}

/** Take a reserved trait's place in the moving entity's row. False when the row holds none for it. */
function claimRow(storage: TableStorage, instance: TraitInstance): boolean {
  const unheld = storage.unheld;
  const index = unheld.indexOf(instance);
  if (index === -1) return false;
  unheld[index] = unheld[unheld.length - 1];
  unheld.pop();
  if (unheld.length === 0) storage.moving = -1;
  return true;
}

/** A dying entity keeps its row until its last table trait leaves, then the row is removed once. */
function shedRow(ctx: WorldContext, eid: number, instance: TraitInstance) {
  const storage = ctx.tables!;
  if (storage.moving === -1) storage.moving = eid;
  else if (storage.moving !== eid) {
    // Another row is in transit, so this one moves a trait at a time.
    moveRow(ctx, eid, instance, false);
    return;
  }
  const unheld = storage.unheld;
  const rows = storage.rows[eid >>> 10];
  const address = rows[eid & 1023] - 1;
  unheld.push(instance);
  if (unheld.length !== storage.chunks[address >>> 10]!.table.traits.length) return;
  while (unheld.length !== 0) unheld.pop();
  removeRow(storage, address);
  rows[eid & 1023] = 0;
  storage.moving = -1;
  storage.version++;
}

/**
 * The command that ends a spawn or destroy whose row is still in transit, because an add or a
 * hook threw part way. The row moves to the table of the traits the entity holds. It does
 * nothing when the row has arrived.
 */
export function applyReleaseRow(ctx: WorldContext, entity: Entity) {
  const storage = ctx.tables!;
  const eid = getEntityId(entity);
  if (storage.moving !== eid) return;
  storage.moving = -1;
  const unheld = storage.unheld;
  while (unheld.length !== 0) moveRow(ctx, eid, unheld.pop()!, false);
}

/** A spawn may end inside a walk, where no existing row may move, so its release waits. */
export function deferReleaseRow(ctx: WorldContext, entity: Entity) {
  if (ctx.tables!.moving === getEntityId(entity)) {
    deferCommand(ctx, applyReleaseRow, entity, undefined, undefined);
  }
}

/** Move an entity's row to the table that gains or loses one trait and return its new address. */
function moveRow(ctx: WorldContext, eid: number, changed: TraitInstance, add: boolean): number {
  const storage = ctx.tables!;
  const rows = (storage.rows[eid >>> 10] ??= new Uint32Array(PAGE_SIZE));
  const old = rows[eid & 1023] - 1;
  const from = old === -1 ? storage.origin : storage.chunks[old >>> 10]!.table;
  const to = findNeighbor(storage, from, changed, add);
  const entity = ctx.entityIndex.dense[ctx.entityIndex.sparse[eid]];
  const address = to === storage.origin ? -1 : appendRow(storage, to, entity);
  const { traits, accessors } = to;
  for (let i = 0; i < traits.length; i++) {
    if (traits[i] !== changed) accessors[i].copy?.(traits[i].store, old, address);
  }
  if (old !== -1) removeRow(storage, old);
  rows[eid & 1023] = address + 1;
  storage.version++;
  return address;
}
