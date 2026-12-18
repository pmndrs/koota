import { sharedSpace } from '@koota/core/src/archetype/space';
import type { ArchetypeSpace } from '@koota/core/src/archetype/types';
import { getEntityId } from '@koota/core/src/entity/handle';
import { $internal } from '@koota/core/src/internal';
import { retireQueryLookups } from '@koota/core/src/query/archetypes';
import { grantTableAccess } from '@koota/core/src/storage/entity-access';
import { fieldDefault, NumericField } from '@koota/core/src/storage/numeric';
import { isRequired } from '@koota/core/src/storage/schema';
import { allocateColumns, createColumnSet, createTableStore } from '@koota/core/src/storage/table';
import type { Store, TraitSchema } from '@koota/core/src/storage/types';
import { holdsTrait } from '@koota/core/src/trait/membership';
import { ensureSharedStore } from '@koota/core/src/trait/shared-records';
import { signalStorage, trait, type WritableContext } from '@koota/core/src/trait/trait';
import type { Trait } from '@koota/core/src/trait/types';
import { createLookup } from '@koota/core/src/view/lookup';

function compatible(a: unknown, b: unknown): boolean {
  if (a instanceof NumericField || b instanceof NumericField) {
    if (
      !(a instanceof NumericField && b instanceof NumericField) ||
      a.array !== b.array ||
      a.shared !== b.shared
    )
      return false;
  }
  const left = fieldDefault(a);
  const right = fieldDefault(b);
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, i) => typeof item === typeof right[i])
    );
  }
  if (typeof left === 'function' || typeof right === 'function')
    return String(left) === String(right);
  return typeof left === typeof right && (left === null) === (right === null);
}

/**
 * Stage replacement columns before touching the live definition. Keep the trait, rows and
 * membership bits so subscriptions and tracking readers see no artificial exits or entries.
 */
export function prepareMigration(current: Trait, input: TraitSchema, label: string) {
  const context = current[$internal] as WritableContext;
  const next = trait(input);
  const fresh = next[$internal];
  const reject = (reason: string): never => {
    throw new Error(`${label}: ${reason}. Keeping the previous schema.`);
  };
  if (context.kind !== 'trait' || context.type !== 'soa' || fresh.type !== 'soa')
    reject('only plain field records can be migrated');
  const schema = current.schema;
  const fields = next.schema as Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) {
    if (Object.hasOwn(schema, key)) {
      if (!compatible(schema[key], value)) reject(`incompatible field "${key}"`);
    } else if (isRequired(value)) reject(`new field "${key}" needs a default`);
  }
  if (context.storage === 'sparse') next.setStorage('sparse');

  const worlds = context.worlds.flatMap((ref) => {
    const ctx = ref.deref();
    if (!ctx) return [];
    if (ctx.deferDepth || ctx.archetypes.leavingId !== -1) reject('world is busy');
    return [ctx];
  });
  // A space may retain a table after a move to sparse storage or the last world reset.
  const spaces = new Set(worlds.map((ctx) => ctx.archetypes.space));
  spaces.add(sharedSpace);
  const tables = new Map<ArchetypeSpace, Store>();
  const sparse = new Map<ArchetypeSpace, Store>();
  for (const space of spaces) {
    if (space.tables.has(current.id))
      tables.set(space, createTableStore(next, space.byId.length) as Store);
    if (context.storage === 'sparse') sparse.set(space, fresh.createStore());
  }
  for (const ctx of worlds) {
    const instance = ctx.traitInstances[current.id]!;
    const { space, nodes } = ctx.archetypes;
    const store = instance.splits ? tables.get(space)! : sparse.get(space)!;
    for (const node of nodes) {
      if (instance.splits) {
        if (!instance.inArchetype[node.id] || !node.capacity) continue;
        allocateColumns({ ...instance, schema: fields, store }, node.id, node.capacity, 0);
      }
      for (const [row, entity] of node.entities.entries()) {
        const id = getEntityId(entity);
        if (!instance.splits && !holdsTrait(ctx, id, instance)) continue;
        const record = context.get(ctx, id, instance.store);
        if (instance.splits) fresh.rowAccessors!.write!(store, node.id, row, record);
        else fresh.add(ctx, id, store, record);
      }
    }
  }

  return () => {
    for (const key of Object.keys(schema)) delete schema[key];
    Object.assign(schema, fields);
    const { createStore, add, set, get, getInto, remove, cursor, rowAccessors, direct, required } =
      fresh;
    Object.assign(context, {
      createStore,
      add,
      set,
      get,
      getInto,
      remove,
      cursor,
      rowAccessors,
      direct,
      required,
      createRecord: undefined,
      sharedStore: undefined,
    });
    for (const [space, store] of tables) {
      const table = space.tables.get(current.id)!;
      table.store = store;
      if (space === sharedSpace) grantTableAccess(current, space.rows, store, table.inArchetype);
    }
    if (sparse.has(sharedSpace) && worlds.some((ctx) => ctx.archetypes.space === sharedSpace)) {
      // Shared readers bind each field's array of pages when the store is created.
      const shared = ensureSharedStore(current) as Record<string, unknown[]>;
      for (const [key, pages] of Object.entries(sparse.get(sharedSpace)!))
        Object.assign(shared[key], pages);
      sparse.set(sharedSpace, shared as Store);
    }
    signalStorage(current);
    for (const ctx of worlds) {
      const instance = ctx.traitInstances[current.id]!;
      const { space, nodes } = ctx.archetypes;
      instance.store = instance.splits ? tables.get(space)! : sparse.get(space)!;
      instance.version++;
      for (const node of nodes) {
        if (node.instances.includes(instance)) node.columns = createColumnSet(node.instances);
      }
      retireQueryLookups(ctx);
      // A pinned trait's lookup omits the storage move check.
      for (const query of ctx.queriesHashMap.values()) {
        for (const { view, instances } of query.viewBindings) {
          if (view && instances.includes(instance)) view.get = createLookup(view);
        }
      }
    }
  };
}
