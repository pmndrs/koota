import { IncompatibleEdit } from '../replace';
import { clearSpawnLists } from '../archetype/spawn-list';
import { sharedSpace } from '../archetype/space';
import type { ArchetypeSpace } from '../archetype/types';
import { getEntityId } from '../entity/handle';
import {
  $held,
  $internal,
  $movedRead,
  $movedSparse,
  $movedWrite,
  $read,
  $sparse,
  $write,
} from '../internal';
import { retireQueryLookups } from '../query/archetypes';
import { grantTableAccess } from '../storage/entity-access';
import { fieldDefault, NumericField } from '../storage/numeric';
import { isRequired } from '../storage/schema';
import { allocateColumns, createColumnSet, createTableStore } from '../storage/table';
import type { EntityAccess, Store, TraitSchema, TraitStorage } from '../storage/types';
import { holdsTrait } from './membership';
import { ensureSharedStore } from './shared-records';
import { signalStorage, trait, type WritableContext } from './trait';
import type { Trait } from './types';

export function replaceableTrait(input?: TraitSchema, storage?: TraitStorage) {
  if (typeof input === 'function' && !isRequired(input)) {
    let initialize = input;
    const value = trait(() => initialize());
    if (storage !== undefined) value.setStorage(storage);
    return {
      value,
      prepare(next: TraitSchema, label: string) {
        if (typeof next !== 'function' || isRequired(next))
          throw new IncompatibleEdit(`${label} changed from a factory.`);
        return () => {
          initialize = next;
        };
      },
    };
  }

  const value = trait(input ?? {});
  if (storage !== undefined) value.setStorage(storage);
  const context = value[$internal] as WritableContext;
  context.schemaId = value.id;
  context.schemaListeners = new Set();
  return {
    value,
    prepare(next: TraitSchema, label: string) {
      return prepareTraitReplacement(value, next, label);
    },
  };
}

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
    return (
      typeof left === 'function' &&
      typeof right === 'function' &&
      isRequired(left) === isRequired(right)
    );
  return typeof left === typeof right && (left === null) === (right === null);
}

/**
 * Stage replacement columns before touching the live definition. Keep the trait, rows and
 * membership bits so subscriptions and tracking readers see no artificial exits or entries.
 */
function prepareTraitReplacement(current: Trait, input: TraitSchema, label: string) {
  const context = current[$internal] as WritableContext;
  const next = trait(input);
  const fresh = next[$internal] as WritableContext;
  const reject = (reason: string): never => {
    throw new IncompatibleEdit(`${label}: ${reason}.`);
  };
  if (context.kind !== 'trait' || context.type !== 'soa' || fresh.type !== 'soa')
    reject('only plain field records can be migrated');
  const schema = current.schema;
  if (!Object.isExtensible(schema) || Object.isFrozen(current))
    reject('the live trait or schema is frozen');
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
    if (ctx.deferDepth || ctx.archetypes.leavingId !== -1)
      throw new Error(`${label}: world is busy.`);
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
    if (space === sharedSpace && tables.has(space)) {
      grantTableAccess(
        next,
        space.rows,
        tables.get(space),
        space.tables.get(current.id)!.inArchetype
      );
    }
    if (context.storage === 'sparse') {
      if (space === sharedSpace) fresh.sharedMask = context.sharedMask;
      sparse.set(
        space,
        space === sharedSpace ? (ensureSharedStore(next) as Store) : fresh.createStore()
      );
    }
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
      schemaId: fresh.id,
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
      sharedStore: fresh.sharedStore,
    });
    for (const [space, store] of tables) space.tables.get(current.id)!.store = store;
    // The compiled accessors close over the staged columns and the live world's masks.
    const access = current as EntityAccess;
    const staged = next as EntityAccess;
    if (tables.has(sharedSpace) || sparse.has(sharedSpace)) {
      access[$read] = staged[$read];
      access[$write] = staged[$write];
      access[$held] = staged[$held];
      access[$sparse] = staged[$sparse];
      if (staged[$movedSparse]) {
        access[$movedRead] = staged[$movedRead];
        access[$movedWrite] = staged[$movedWrite];
        access[$movedSparse] = true;
      }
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
      // A new field factory can turn a default-only spawn into one that needs initialization.
      clearSpawnLists(ctx.archetypes);
      retireQueryLookups(ctx);
    }
  };
}
