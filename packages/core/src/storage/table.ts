import { getEntityId, PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { createInitializer } from './accessors';
import { getStride } from './schema';
import { createColumn } from './stores';
import type { Store } from './types';

/** Physical pages belong to one table or to one page of retained entity values. */
export type TableStorage = {
  tables: Map<string, Archetype>;
  rows: Uint32Array[];
  chunks: (
    { owner: Archetype; block: number; entities: Entity[]; lastRemoval: number } | undefined
  )[];
  retained: number[];
  origin: Archetype;
  version: number;
};

export type Archetype = {
  traits: TraitInstance[];
  edges: Map<TraitInstance, Archetype>;
  pages: number[];
  entities: Entity[][];
  length: number;
};

export type TableColumn = {
  /** One plus the physical slot, including the last value of a removed trait. */
  slots: Uint32Array[];
  raw: Store<any> | undefined;
};

/** Store entities with the same combination of wrapped traits in adjacent rows. */
export function table<T extends Trait>(trait: T): T {
  const context = trait[$internal];
  if (context.table) return trait;
  if (context.registered || context.kind !== 'trait' || context.onRegister !== undefined) {
    throw new Error('Koota: Wrap an ordinary trait with table() before registering it.');
  }
  const { add, get, getInto, set } = context;
  const initialize = createInitializer(trait.schema);
  Object.assign(context, {
    table: true,
    onRegister(ctx: WorldContext, instance: TraitInstance) {
      if (ctx.tables === undefined) {
        const origin = createArchetype([]);
        ctx.tables = {
          tables: new Map([['', origin]]),
          rows: [],
          chunks: [undefined],
          retained: [],
          origin,
          version: 0,
        };
      }
      instance.table = { slots: [], raw: undefined };
      // An Or projection may borrow a cursor for a trait that this entity has never held.
      allocatePage(instance, 0, 1);
    },
    add(ctx: WorldContext, eid: number, store: Store<any>, value: unknown) {
      // User factories may throw or spawn. Finish them before reserving a row.
      const record = initialize(value);
      const instance = ctx.traitInstances[trait.id]!;
      const slot = migrate(ctx, eid, instance, true);
      if (context.type === 'aos') (store as unknown[][])[slot >>> 10][slot & 1023] = record;
      else if (context.type === 'soa') add(ctx, slot, store, record);
    },
    get(ctx: WorldContext, eid: number, store: Store<any>) {
      return get(ctx, Math.max(0, tableSlot(ctx.traitInstances[trait.id]!, eid)), store);
    },
    getInto(ctx: WorldContext, eid: number, store: Store<any>, out: any) {
      return getInto(ctx, tableSlot(ctx.traitInstances[trait.id]!, eid), store, out);
    },
    set(ctx: WorldContext, eid: number, store: Store<any>, value: unknown) {
      return set(ctx, tableSlot(ctx.traitInstances[trait.id]!, eid), store, value);
    },
    remove(ctx: WorldContext, eid: number) {
      migrate(ctx, eid, ctx.traitInstances[trait.id]!, false);
    },
  });
  return trait;
}

function createArchetype(traits: TraitInstance[]): Archetype {
  return { traits, edges: new Map(), pages: [], entities: [], length: 0 };
}

function neighbor(storage: TableStorage, from: Archetype, column: TraitInstance, add: boolean) {
  let next = from.edges.get(column);
  if (next) return next;
  const traits = add
    ? [...from.traits, column].sort((a, b) => a.trait.id - b.trait.id)
    : from.traits.filter((member) => member !== column);
  const key = traits.map((member) => member.trait.id).join(',');
  next = storage.tables.get(key);
  if (!next) storage.tables.set(key, (next = createArchetype(traits)));
  next.edges.set(column, from);
  from.edges.set(column, next);
  return next;
}

function allocatePage(instance: TraitInstance, page: number, capacity = PAGE_SIZE) {
  const store = instance.store;
  if (Array.isArray(store)) store[page] = [];
  else
    for (const key in store)
      store[key][page] = createColumn((instance.schema as Record<string, unknown>)[key], capacity);
}

function append(storage: TableStorage, table: Archetype, entity: Entity): number {
  const block = table.length >>> 10;
  let page = table.pages[block];
  if (page === undefined) {
    const entities: Entity[] = [];
    page = storage.chunks.push({ owner: table, block, entities, lastRemoval: 0 }) - 1;
    table.pages.push(page);
    table.entities.push(entities);
    for (const member of table.traits) allocatePage(member, page);
  }
  const offset = table.length++ & 1023;
  table.entities[block].push(entity);
  return page * PAGE_SIZE + offset;
}

export function tableSlot(instance: TraitInstance, eid: number): number {
  return (instance.table!.slots[eid >>> 10]?.[eid & 1023] ?? 0) - 1;
}

function point(instance: TraitInstance, eid: number, slot: number) {
  const column = instance.table!;
  const id = eid >>> 10;
  let page = column.slots[id];
  if (!page) {
    column.slots[id] = page = new Uint32Array(PAGE_SIZE);
    if (column.raw) exposePage(instance, column.raw, id);
  }
  page[eid & 1023] = slot + 1;
}

function copy(instance: TraitInstance, from: number, to: number) {
  const store = instance.store;
  if (Array.isArray(store)) {
    store[to >>> 10][to & 1023] = store[from >>> 10][from & 1023];
  } else {
    for (const key in store) {
      const stride = getStride(instance.schema, key) || 1;
      const src = store[key][from >>> 10];
      const dst = store[key][to >>> 10];
      for (let k = 0; k < stride; k++)
        dst[(to & 1023) * stride + k] = src[(from & 1023) * stride + k];
    }
  }
}

function removeRow(storage: TableStorage, slot: number) {
  const chunk = storage.chunks[slot >>> 10]!;
  const { owner: table, block } = chunk;
  const last = --table.length;
  const lastBlock = last >>> 10;
  const other = table.entities[lastBlock].pop()!;
  const tail = table.pages[lastBlock] * PAGE_SIZE + (last & 1023);
  // A swap can overwrite a row in one chunk and remove the last row of another.
  chunk.lastRemoval = storage.version + 1;
  if (lastBlock !== block) storage.chunks[table.pages[lastBlock]]!.lastRemoval = chunk.lastRemoval;
  if (tail !== slot) {
    table.entities[block][slot & 1023] = other;
    const eid = getEntityId(other);
    storage.rows[eid >>> 10][eid & 1023] = slot + 1;
  }
  for (const member of table.traits) {
    if (tail !== slot) {
      copy(member, tail, slot);
      point(member, getEntityId(other), slot);
    }
    member.trait[$internal].clear?.(tail, member.store);
  }
}

/** Each live entity has one location, shared by all its table traits. */
function migrate(ctx: WorldContext, eid: number, changed: TraitInstance, add: boolean) {
  const storage = ctx.tables!;
  const id = eid >>> 10;
  const locations = (storage.rows[id] ??= new Uint32Array(PAGE_SIZE));
  const old = locations[eid & 1023] - 1;
  const from = old === -1 ? storage.origin : storage.chunks[old >>> 10]!.owner;
  const to = neighbor(storage, from, changed, add);
  const entity = ctx.entityIndex.dense[ctx.entityIndex.sparse[eid]];
  const slot = to === storage.origin ? -1 : append(storage, to, entity);
  for (const member of to.traits) {
    if (member !== changed) copy(member, old, slot);
    point(member, eid, slot);
  }
  if (!add) {
    // Retention also serves Removed queries registered after the removal.
    let page = storage.retained[id];
    if (page === undefined) storage.retained[id] = page = storage.chunks.push(undefined) - 1;
    const store = changed.store;
    const first = Array.isArray(store) ? store : store[Object.keys(store)[0]];
    if (first && !first[page]) allocatePage(changed, page);
    const retained = page * PAGE_SIZE + (eid & 1023);
    copy(changed, old, retained);
    point(changed, eid, retained);
  } else if (changed.trait[$internal].clear && storage.retained[id] !== undefined) {
    clearRetained(ctx, changed, eid);
  }
  if (old !== -1) removeRow(storage, old);
  locations[eid & 1023] = slot + 1;
  storage.version++;
  return slot;
}

function clearRetained(ctx: WorldContext, instance: TraitInstance, eid: number) {
  const page = ctx.tables!.retained[eid >>> 10];
  const store = instance.store;
  const first = Array.isArray(store) ? store : store[Object.keys(store)[0]];
  if (first?.[page]) instance.trait[$internal].clear?.(page * PAGE_SIZE + (eid & 1023), store);
}

export function evictTableValue(instance: TraitInstance, eid: number) {
  const slot = tableSlot(instance, eid);
  if (slot < 0) return;
  instance.trait[$internal].clear?.(slot, instance.store);
  point(instance, eid, -1);
}

/** Raw entity-indexed views translate offsets only when a caller asks for that layout. */
export function entityIndexedStore(instance: TraitInstance): Store<any> {
  const column = instance.table!;
  if (column.raw) return column.raw;
  const raw = instance.trait[$internal].createStore();
  for (const id of Object.keys(column.slots)) exposePage(instance, raw, Number(id));
  return (column.raw = raw);
}

function exposePage(instance: TraitInstance, raw: Store<any>, id: number) {
  const store = instance.store;
  if (Array.isArray(raw) && Array.isArray(store)) {
    raw[id] = indirectColumn(instance.table!.slots[id], store, 1);
  } else {
    for (const key of Object.keys(raw)) {
      (raw as Record<string, unknown[][]>)[key][id] = indirectColumn(
        instance.table!.slots[id],
        (store as Record<string, unknown[][]>)[key],
        getStride(instance.schema, key) || 1
      );
    }
  }
}

function indirectColumn(slots: Uint32Array, pages: unknown[][], stride: number): unknown[] {
  const capacity = PAGE_SIZE * stride;
  function offset(key: string | symbol) {
    if (typeof key !== 'string') return -1;
    const n = Number(key);
    return Number.isInteger(n) && n >= 0 && n < capacity && String(n) === key ? n : -1;
  }
  return new Proxy(new Array(capacity), {
    get(target, key, receiver) {
      const i = offset(key);
      if (i < 0) return Reflect.get(target, key, receiver);
      const slot = slots[Math.floor(i / stride)] - 1;
      return slot < 0 ? undefined : pages[slot >>> 10][(slot & 1023) * stride + (i % stride)];
    },
    ownKeys(target) {
      const keys: (string | symbol)[] = [];
      for (let row = 0; row < slots.length; row++) {
        if (slots[row] === 0) continue;
        for (let k = 0; k < stride; k++) keys.push(String(row * stride + k));
      }
      return keys.concat(Reflect.ownKeys(target));
    },
    getOwnPropertyDescriptor(target, key) {
      const i = offset(key);
      if (i < 0) return Reflect.getOwnPropertyDescriptor(target, key);
      const slot = slots[Math.floor(i / stride)] - 1;
      if (slot < 0) return;
      return {
        configurable: true,
        enumerable: true,
        writable: true,
        value: pages[slot >>> 10][(slot & 1023) * stride + (i % stride)],
      };
    },
    has(target, key) {
      const i = offset(key);
      return i < 0 ? Reflect.has(target, key) : slots[Math.floor(i / stride)] !== 0;
    },
    set(target, key, value, receiver) {
      const i = offset(key);
      if (i < 0) return Reflect.set(target, key, value, receiver);
      const slot = slots[Math.floor(i / stride)] - 1;
      if (slot < 0) return false;
      pages[slot >>> 10][(slot & 1023) * stride + (i % stride)] = value;
      return true;
    },
  });
}
