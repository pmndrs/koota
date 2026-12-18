import { IncompatibleEdit, worldRef } from '../replace';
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
import { createTableFactory, type TableFactory } from '../storage/owned-table';
import { isRequired } from '../storage/schema';
import { reserveArchetypeColumns, createColumnSet, createTableStore } from '../storage/table';
import type { EntityAccess, RowSchema, Store, TraitSchema, TraitStorage } from '../storage/types';
import type { WorldContext } from '../world/types';
import { holdsTrait } from './membership';
import { ensureSharedStore } from './shared-records';
import { applyStorage, signalStorage, trait, type WritableContext } from './trait';
import type { Trait } from './types';

export function replaceableTrait(input?: TraitSchema | readonly [RowSchema], storage?: TraitStorage) {
  if (Array.isArray(input)) {
    const value = trait(input as unknown as TraitSchema);
    if (storage !== undefined) value.setStorage(storage);
    return {
      value,
      prepare: (next: unknown, label: string) => prepareRowEdit(value, next, label),
    };
  }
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

  const value = trait((input as TraitSchema) ?? {});
  if (storage !== undefined) value.setStorage(storage);
  const context = value[$internal] as WritableContext;
  const worlds = new Set<WeakRef<WorldContext>>();
  const register = context.onRegister;
  context.onRegister = (ctx, instance) => {
    register?.(ctx, instance);
    worlds.add(worldRef(ctx));
  };
  context.schemaId = value.id;
  context.schemaListeners = new Set();
  return {
    value,
    prepare(next: TraitSchema, label: string) {
      return prepareTraitReplacement(value, next, label, worlds);
    },
  };
}

/** Tables keep their rows and give new ones the edited defaults. */
export function prepareRowEdit(current: Trait, next: unknown, label: string) {
  if (!Array.isArray(next)) throw new IncompatibleEdit(`${label} changed from an owned table.`);
  const { row } = current.schema as unknown as TableFactory;
  const edited = createTableFactory(next as unknown as [RowSchema]).row;
  const names = Object.keys(edited);
  if (
    names.length !== Object.keys(row).length ||
    !names.every((name) => Object.hasOwn(row, name) && compatible(row[name], edited[name]))
  )
    throw new IncompatibleEdit(`${label}: the fields of an owned table changed.`);
  return () => void Object.assign(row, edited);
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
function prepareTraitReplacement(
  current: Trait,
  input: TraitSchema,
  label: string,
  refs: Set<WeakRef<WorldContext>>
) {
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
  const worlds: WorldContext[] = [];
  let needsSparse = context.storage === 'sparse';
  for (const ref of refs) {
    const ctx = ref.deref();
    if (!ctx?.traitInstances[current.id]) {
      refs.delete(ref);
      continue;
    }
    if (ctx.scopeDepth || ctx.deferDepth || ctx.archetypes.leavingId !== -1)
      throw new Error(`${label}: world is busy.`);
    needsSparse ||= !ctx.traitInstances[current.id]!.splits;
    worlds.push(ctx);
  }
  // A space may retain a table after a move to sparse storage or the last world reset.
  const spaces = new Set(worlds.map((ctx) => ctx.archetypes.space));
  spaces.add(sharedSpace);
  const tables = new Map<ArchetypeSpace, Store>();
  for (const space of spaces) {
    const table = space.tables.get(current.id);
    if (!table) continue;
    const store = createTableStore(next, space.byId.length) as Store;
    tables.set(space, store);
    if (space === sharedSpace) grantTableAccess(next, space.rows, store, table.inArchetype);
  }
  // Shared entity handles may need both access paths, even after the last sparse world reset.
  if (context.sharedStore !== undefined) {
    fresh.sharedMask = context.sharedMask;
    ensureSharedStore(next);
  }
  const sparse = { ...fresh };
  if (needsSparse) applyStorage(next, sparse, 'sparse');
  const migrations = worlds.map((ctx) => {
    const instance = ctx.traitInstances[current.id]!;
    const { space, nodes } = ctx.archetypes;
    const store = instance.splits
      ? tables.get(space)!
      : space === sharedSpace
        ? fresh.sharedStore!
        : fresh.createStore();
    for (const node of nodes) {
      if (instance.splits) {
        if (!instance.inArchetype[node.id] || !node.capacity) continue;
        const slot = node.columns.starts[node.instances.indexOf(instance)];
        reserveArchetypeColumns({ ...instance, schema: fields, store }, node.id, node.capacity, slot);
      }
      for (const [row, entity] of node.entities.entries()) {
        const id = getEntityId(entity);
        if (!instance.splits && !holdsTrait(ctx, id, instance)) continue;
        const record = instance.context.get(ctx, id, instance.store);
        if (instance.splits) fresh.rowAccessors!.write!(store, node.id, row, record);
        else sparse.add(ctx, id, store, record);
      }
    }
    return { ctx, instance, store };
  });

  // Keep each world's storage choice and its evidence for the next review.
  function install(target: WritableContext) {
    Object.assign(target, {
      schemaId: fresh.id,
      createStore: fresh.createStore,
      compiled: fresh.compiled,
      direct: fresh.direct,
      required: fresh.required,
      createRecord: undefined,
      sharedStore: fresh.sharedStore,
      tableStore: fresh.tableStore,
    });
    applyStorage(current, target, target.storage);
    signalStorage(target);
  }

  return () => {
    for (const key of Object.keys(schema)) delete schema[key];
    Object.assign(schema, fields);
    install(context);
    for (const [space, store] of tables) space.tables.get(current.id)!.store = store;
    // The compiled accessors close over the staged columns and the live world's masks.
    const access = current as EntityAccess;
    const staged = next as EntityAccess;
    if (tables.has(sharedSpace) || fresh.sharedStore !== undefined) {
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
    for (const { ctx, instance, store } of migrations) {
      if (instance.context !== context) install(instance.context as WritableContext);
      instance.set = instance.context.set;
      instance.store = store;
      instance.version++;
      for (const node of ctx.archetypes.nodes) {
        if (!node.instances.includes(instance)) continue;
        node.columns = createColumnSet(node.instances);
        node.writer = undefined;
      }
      ctx.archetypes.onLayoutChange?.();
      // Every table of the trait has new columns, so what was read of them no longer stands.
      ctx.archetypes.revision++;
      retireQueryLookups(ctx);
    }
  };
}
