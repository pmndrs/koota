import { $internal } from '../internal';
import { createRecordFunction, createSchemaAccessors, storesDirectly } from '../storage/accessors';
import { isRequired, validateSchema } from '../storage/schema';
import { createClearFunction, createStore } from '../storage/stores';
import { createTableAccessors } from '../storage/table';
import type { Norm, StoreType, TraitSchema, TraitStorage } from '../storage/types';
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

function createTrait(schema?: Record<string, never>): TagTrait;
function createTrait<S extends TraitSchema>(schema: S): Trait<Norm<S>>;
function createTrait<S extends TraitSchema>(schema: S = tagSchema as S): Trait<Norm<S>> {
  // A plain trait is stored in tables until setStorage says otherwise.
  return createTraitDefinition(schema, 'trait', undefined, 'table', false);
}

export const trait = createTrait;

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
  const isAoS = typeof schema === 'function';
  const isTag = !isAoS && Object.keys(schema).length === 0;
  const type: StoreType = isAoS ? 'aos' : isTag ? 'tag' : 'soa';

  validateSchema(schema);

  const id = traitId++;
  const table = storage === 'table' ? createTableAccessors(schema, type) : undefined;
  const { add, set, get, getInto, remove, cursor } =
    accessors ?? table ?? createSchemaAccessors(schema, type);
  const context: TraitContext<S> = {
    id,
    sharedMask: { slot: -1, users: 0, table: sharedEmptyMaskTable, bit: 0 },
    sharedStore: undefined,
    createStore: () => createStore(schema),
    // A table row is cleared when it is vacated, so eviction by entity id has nothing to release.
    clear: table ? undefined : createClearFunction(schema),
    add,
    set,
    get,
    getInto,
    remove,
    cursor,
    storage,
    pinned,
    rowAccessors: table?.rowAccessors,
    // Another kind brings accessors of its own, which say nothing of this.
    direct: accessors === undefined && storesDirectly(schema, type),
    registered: false,
    onRegister: undefined,
    machine: undefined,
    relation: null,
    kind,
    identifier: undefined,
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

  // Configurable, since the storage can still be set before any world uses the trait. A plain
  // value keeps the trait's shape fast to read.
  Object.defineProperty(Trait, 'storage', {
    value: storage,
    writable: false,
    enumerable: true,
    configurable: true,
  });

  Object.defineProperty(Trait, 'setStorage', {
    value: setTraitStorage,
    writable: false,
    enumerable: false,
    configurable: false,
  });

  // Most traits never build a record, so the builder compiles on first use.
  let create: (() => unknown) | undefined;
  Object.defineProperty(Trait, 'record', {
    value: () => (create ??= createRecordFunction[context.type](schema))(),
    writable: false,
    enumerable: false,
    configurable: false,
  });

  return Trait;
}

/** Relations and identifiers use a backing trait for presence, queries and subscriptions. */
export function resolveTrait(input: TraitInput): Trait {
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

type WritableContext = { -readonly [K in keyof TraitContext]: TraitContext[K] };

/**
 * The setStorage method of every trait. It says where the trait's records live and returns the
 * trait, so it can follow the definition. It has to be called before a world uses the trait,
 * since a world builds the trait's columns and archetypes around its storage when it first sees
 * it. A storage that was set stays as it is. Nothing moves the trait out of it later.
 */
function setTraitStorage<T extends Trait>(this: T, storage: TraitStorage): T {
  const context = this[$internal] as WritableContext;
  if (context.kind !== 'trait') {
    throw new Error(
      `Koota: [TRAIT_STORAGE] Only a plain trait has a storage to set. Trait ${this.id}.`
    );
  }
  if (context.registered) {
    throw new Error(
      `Koota: [TRAIT_STORAGE] Set a trait's storage before a world uses it. Trait ${this.id}.`
    );
  }
  if (context.storage !== storage) applyStorage(this, context, storage);
  context.pinned = true;
  return this;
}

/** Swaps the accessors of a trait that no world has registered for those of another storage. */
function applyStorage(trait: Trait, context: WritableContext, storage: TraitStorage) {
  const schema = trait.schema as TraitSchema;
  const table = storage === 'table' ? createTableAccessors(schema, context.type) : undefined;
  const { add, set, get, getInto, remove, cursor } =
    table ?? createSchemaAccessors(schema, context.type);
  Object.assign(context, { add, set, get, getInto, remove, cursor });
  context.storage = storage;
  Object.defineProperty(trait, 'storage', { value: storage });
  context.rowAccessors = table?.rowAccessors;
  // A table row is cleared when it is vacated, so eviction by entity id has nothing to release.
  context.clear = table ? undefined : createClearFunction(schema);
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
  return true;
}
