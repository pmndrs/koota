import { $internal } from '../internal';
import { createSchemaAccessors, storesDirectly } from '../storage/accessors';
import { $trait, NumericField, typed } from '../storage/numeric';
import { isRequired, requireTypedMarker, validateSchema } from '../storage/schema';
import { createStoreFactory } from '../storage/stores';
import { createTableAccessors } from '../storage/table';
import type { FieldSchema, Norm, StoreType, TraitSchema, TraitStorage } from '../storage/types';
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
import { storageHook } from './storage-hook';

const tagSchema = Object.freeze({});
let traitId = 0;

type MergeFields<Groups extends FieldSchema[]> = Groups extends [
  infer First extends FieldSchema,
  ...infer Rest extends FieldSchema[],
]
  ? First & MergeFields<Rest>
  : {};

function createTrait(schema?: Record<string, never>): TagTrait;
/** Combine groups of fields, each with its own storage type, into one trait. */
function createTrait<Groups extends [FieldSchema, FieldSchema, ...FieldSchema[]]>(
  ...groups: Groups
): Trait<Norm<MergeFields<Groups>>>;
function createTrait<S extends TraitSchema>(schema: S): Trait<Norm<S>>;
function createTrait(...groups: (TraitSchema | undefined)[]): Trait {
  let schema = groups[0] === undefined ? tagSchema : groups[0];
  if (groups.length > 1) {
    // Merging onto an ordinary object would mix descriptors into the shape of app records.
    const fields: FieldSchema = Object.create(null);
    for (const group of groups) {
      if (!group || typeof group !== 'object' || Array.isArray(group)) {
        throw new TypeError('Koota: Combine field schemas only. A trait factory must stand alone.');
      }
      if ($trait in group) Object.assign(fields, typed);
      for (const key of Object.keys(group)) {
        if (key in fields) throw new Error(`Koota: Duplicate trait field "${key}".`);
        const field = group[key];
        if (field instanceof NumericField) requireTypedMarker(group);
        fields[key] = field;
      }
    }
    schema = fields;
  }
  // A plain trait starts in the tables unless setStorage declares otherwise.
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

  validateSchema(schema, kind === 'relation');

  const id = traitId++;
  const table = storage === 'table' ? createTableAccessors(schema, type) : undefined;
  const { add, set, get, getInto, remove, cursor } =
    accessors ?? table ?? createSchemaAccessors(schema, type);
  const context: TraitContext<S> = {
    id,
    sharedMask: { slot: -1, users: 0, table: sharedEmptyMaskTable, bit: 0 },
    sharedStore: undefined,
    createStore: createStoreFactory(schema),
    add,
    set,
    get,
    getInto,
    remove,
    cursor,
    storage,
    pinned,
    storageKey: {},
    worlds: [],
    rowAccessors: table?.rowAccessors,
    // Another kind brings accessors of its own, which say nothing of this.
    direct: accessors === undefined && storesDirectly(schema, type),
    registered: false,
    valueModifiers: undefined,
    globalModifier: undefined,
    readModifier: undefined,
    globalReadModifier: undefined,
    access: undefined,
    accessCache: undefined,
    createRecord: undefined,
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

export type WritableContext = { -readonly [K in keyof TraitContext]: TraitContext[K] };

function getTraitStorage(this: Trait): TraitStorage {
  return this[$internal].storage;
}

/**
 * The setStorage method of every trait. It declares where the trait's records live and returns
 * the trait, so it can follow the definition. A storage is either declared before any world uses
 * the trait or left to the world, which may move a table trait to storage by entity id when it is
 * at rest. A declared storage is final, so nothing outside the world changes a storage in use.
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
  if (context.storage !== storage) applyStorage(this, context, storage);
  context.pinned = true;
  return this;
}

/**
 * Advances when a trait changes its storage. Whatever is compiled or bound against where a trait
 * is stored notes the epoch it was made in and is made again when it is used in a later one.
 */
export let storageEpoch = 0;

/** Swaps the accessors of a trait for those of another storage. */
export function applyStorage(trait: Trait, context: WritableContext, storage: TraitStorage) {
  const schema = trait.schema as TraitSchema;
  const table = storage === 'table' ? createTableAccessors(schema, context.type) : undefined;
  const { add, set, get, getInto, remove, cursor } =
    table ?? createSchemaAccessors(schema, context.type);
  Object.assign(context, { add, set, get, getInto, remove, cursor });
  context.storage = storage;
  context.storageKey = {};
  storageEpoch++;
  storageHook.access?.(trait);
  context.rowAccessors = table?.rowAccessors;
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
