import { $internal } from '../internal';
import type { Relation } from '../relation/types';
import { endResolutions } from '../resolution';
import { columnAllocator, tableAllocators } from '../storage/column-allocator';
import { createSchemaAccessors, storesDirectly } from '../storage/accessors';
import {
  fromStandardSchema,
  isStandardJSONSchema,
  type StandardFields,
  type StandardJSONSchema,
} from '../storage/from-standard-schema';
import { createTableFactory } from '../storage/owned-table';
import { isRequired, resolveSchema } from '../storage/schema';
import { createStoreFactory } from '../storage/stores';
import { createTableAccessors } from '../storage/table';
import type {
  CheckTuples,
  Norm,
  ResizableTable,
  RecordDefaults,
  RowColumns,
  RowSchema,
  StoreType,
  TraitSchema,
  TraitStorage,
  Tuple,
} from '../storage/types';
import { sharedEmptyMaskTable } from './mask-table';
import type {
  RequiresInit,
  TagTrait,
  Trait,
  TraitAccessors,
  TraitContext,
  TraitInit,
  TraitInput,
  TraitKind,
} from './types';

const tagSchema = Object.freeze({});
let traitId = 0;

type ConvertedTrait<S> =
  S extends Record<string, never> ? TagTrait : S extends TraitSchema ? Trait<Norm<S>> : never;

function createTrait(schema?: Record<string, never>): TagTrait;
function createTrait<Input extends object, Output extends object>(
  schema: StandardJSONSchema<Input, Output>
): ConvertedTrait<StandardFields<Input, Output>>;
function createTrait<T extends Record<string, unknown> = never>(
  schema: NoInfer<RecordDefaults<T> & CheckTuples<T>>
): Trait<RecordDefaults<T>>;
function createTrait<T extends Record<string, unknown> = never>(
  schema: NoInfer<RecordDefaults<T, Tuple> & CheckTuples<T>>
): Trait<RecordDefaults<T, Tuple>>;
/** In brackets, a schema describes a row of a table that the entity owns. */
function createTrait<S extends RowSchema>(
  schema: readonly [S & CheckTuples<S>]
): Trait<() => ResizableTable<RowColumns<Norm<S>>>>;
function createTrait<S extends TraitSchema>(schema: S & CheckTuples<S>): Trait<Norm<S>>;
function createTrait(
  schema: TraitSchema | StandardJSONSchema | readonly [RowSchema] = tagSchema
): Trait {
  if (isStandardJSONSchema(schema)) schema = fromStandardSchema(schema);
  // A plain trait starts in the tables unless setStorage declares otherwise.
  return createTraitDefinition(schema as TraitSchema, 'trait', undefined, 'table', false);
}

export const trait = createTrait;

/**
 * The tag a living entity holds from the moment it loses a trait until it gains the trait back.
 * It is stored by entity id, so it moves no row, and destroy clears it with the entity's traits.
 */
export function ensureLossTag(source: Trait): Trait {
  const context = source[$internal];
  if (context.loss === undefined) {
    context.loss = createTrait().setStorage('sparse');
    context.loss[$internal].lossOf = source;
  }
  return context.loss;
}

/**
 * The kind controls membership. The schema's type and the storage choose the accessors unless
 * the caller provides them.
 */
export function createTraitDefinition<S extends TraitSchema>(
  schema: S,
  kind: Exclude<TraitKind, 'machine'>,
  accessors?: TraitAccessors<S>,
  storage: TraitStorage = 'sparse',
  pinned = true
): Trait<Norm<S>> {
  if (Array.isArray(schema)) schema = createTableFactory(schema as never) as unknown as S;
  const isAoS = typeof schema === 'function';
  const isTag = !isAoS && Object.keys(schema).length === 0;
  const type: StoreType = isAoS ? 'aos' : isTag ? 'tag' : 'soa';

  const declared = schema;
  schema = resolveSchema(schema, kind === 'relation');
  const allocate =
    kind === 'trait' && type === 'soa' && !pinned
      ? columnAllocator?.bind(declared, schema)
      : undefined;
  if (allocate) pinned = true;

  const id = traitId++;
  const table = storage === 'table' ? createTableAccessors(schema, type, allocate) : undefined;
  const sparse = accessors || table ? undefined : createSchemaAccessors(schema, type);
  const { add, set, get, getInto, remove, cursor } = (accessors ?? table ?? sparse)!;
  const context: TraitContext<S> = {
    id,
    sharedMask: { slot: -1, users: 0, tables: 0, table: sharedEmptyMaskTable, bit: 0 },
    sharedStore: undefined,
    tableStore: undefined,
    createStore: createStoreFactory(schema),
    add,
    set,
    get,
    getInto,
    remove,
    cursor,
    storage,
    pinned,
    compiled: { table, sparse },
    storageKey: {},
    review: undefined,
    rowAccessors: table?.rowAccessors,
    // Another kind brings accessors of its own, which say nothing of this.
    direct: accessors === undefined && storesDirectly(schema, type),
    registered: false,
    valueModifiers: undefined,
    globalModifier: undefined,
    readModifier: undefined,
    createRecord: undefined,
    onRegister: allocate
      ? (world, instance) => {
          tableAllocators.set(instance, { world, fields: allocate });
        }
      : undefined,
    isQuiet: undefined,
    release: undefined,
    machine: undefined,
    relation: null,
    kind,
    identifier: undefined,
    loss: undefined,
    lossOf: undefined,
    type,
    required: (isRequired(schema) || Object.values(schema).some(isRequired)) as RequiresInit<S>,
  };
  const Trait = Object.assign(
    (params: TraitInit<Norm<S>>): [Trait<Norm<S>>, TraitInit<Norm<S>>] => [Trait, params],
    { [$internal]: context }
  ) as unknown as Trait<Norm<S>>;

  Object.defineProperty(Trait, 'id', {
    value: context.id,
    writable: false,
    enumerable: true,
    configurable: false,
  });

  Object.defineProperty(Trait, 'schema', {
    value: schema,
    writable: false,
    enumerable: true,
    configurable: false,
  });

  // Shared getter keeps fast properties and the same hidden class when storage promotes.
  Object.defineProperty(Trait, 'storage', {
    get: getTraitStorage,
    enumerable: true,
    configurable: false,
  });

  Object.defineProperty(Trait, 'setStorage', {
    value: setTraitStorage,
    writable: false,
    enumerable: false,
    configurable: false,
  });

  return Trait;
}

/** Relations and identifiers use a backing trait for presence, queries and subscriptions. */
export function resolveTrait(input: TraitInput | Relation<Trait>): Trait {
  const context = input[$internal];
  return ('trait' in context ? context.trait : input) as Trait;
}

function requirePair(): never {
  throw new Error('Koota: [NO_ACCESSORS] Use a pair to write a relation or identifier.');
}

/** The backing trait represents membership. Data belongs to the pair. */
export const pairTraitAccessors: TraitAccessors = {
  add: requirePair,
  set: requirePair,
  get: () => undefined,
  getInto: () => undefined,
  remove: requirePair,
  cursor: undefined,
};

export type WritableContext = { -readonly [K in keyof TraitContext]: TraitContext[K] };

function getTraitStorage(this: Trait): TraitStorage {
  return this[$internal].storage;
}

/**
 * Whether the trait domain chooses the trait's storage: a plain trait with none declared. A
 * machine stores its states by entity id itself.
 */
export function isMovable(context: TraitContext): boolean {
  return context.kind === 'trait' && !context.pinned && context.machine === undefined;
}

/**
 * The setStorage method of every trait. It declares where the trait's records live and returns
 * the trait, so it can follow the definition. A storage is either declared before any world uses
 * the trait or left to the trait domain, which moves the trait when its worlds are at rest. A
 * declared storage is final.
 */
function setTraitStorage<T extends Trait>(this: T, storage: TraitStorage): T {
  const context = this[$internal] as WritableContext;
  // A machine stores its states by entity id itself.
  if (context.kind !== 'trait' || context.machine !== undefined) {
    throw new Error(
      `Koota: [TRAIT_STORAGE] Only a plain trait has a storage to set. Trait ${this.id}.`
    );
  }
  if (context.registered) {
    throw new Error(
      `Koota: [TRAIT_STORAGE] Set a trait's storage before a world uses it. Trait ${this.id}.`
    );
  }
  if (context.storage !== storage) {
    applyStorage(this, context, storage);
    signalStorage(context);
  }
  context.pinned = true;
  return this;
}

/**
 * Advances when a trait changes its storage. Whatever is compiled or bound against where a trait
 * is stored notes the epoch it was made in and is made again when it is used in a later one.
 */
export let storageEpoch = 0;

/**
 * Swaps the accessors of a trait for those of another storage. The accessors of a storage are
 * compiled once for the trait and shared by every world that stores it that way.
 */
export function applyStorage(trait: Trait, context: WritableContext, storage: TraitStorage) {
  const schema = trait.schema as TraitSchema;
  const compiled = context.compiled;
  const table =
    storage === 'table' ? (compiled.table ??= createTableAccessors(schema, context.type)) : undefined;
  const { add, set, get, getInto, remove, cursor } =
    table ?? (compiled.sparse ??= createSchemaAccessors(schema, context.type));
  Object.assign(context, { add, set, get, getInto, remove, cursor });
  context.storage = storage;
  context.rowAccessors = table?.rowAccessors;
}

/**
 * The one signal that a trait has changed storage, sent once its records are where they now
 * live. The epoch says some trait moved, and the trait's new key says which.
 */
export function signalStorage(context: WritableContext) {
  context.storageKey = {};
  storageEpoch++;
  endResolutions();
}

/**
 * Stores a trait by entity id from here on, when it is still free to move: no world uses it yet
 * and setStorage has not been called on it. A machine does this to its states, which come and go
 * on an entity by design.
 */
export function storeByEntity(trait: Trait): boolean {
  const context = trait[$internal] as WritableContext;
  if (context.storage === 'sparse') return true;
  if (context.pinned || context.registered) return false;
  applyStorage(trait, context, 'sparse');
  signalStorage(context);
  return true;
}
