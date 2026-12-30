import { assertsEnabled } from '../build-flags';
import { $internal, $stable } from '../internal';
import { assertRelationCalled, isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { ensureLossTag, resolveTrait } from '../trait/trait';
import type { ExtractModifierTraits, TagTrait, Trait, TraitInput } from '../trait/types';
import { $modifier, isModifier, isStableParameter, isWorldTerm, sameParams } from './query';
import type {
  GlobalModifier,
  IndexModifier,
  Modifier,
  ModifierCache,
  ModifierInput,
  OrModifier,
  OrParameter,
  ReadModifier,
  ReadTerm,
  RowModifier,
  SelfModifier,
  SelectionModifier,
  ArchetypeHandle,
  ArchetypeModifier,
  TrackingModifierFactory,
  ValuePredicate,
  WhereModifier,
} from './types';

/**
 * Returns the modifier an earlier call created from the same inputs. A query written inline
 * passes the same objects on every run, which lets the world find it again without hashing.
 */
function internModifier<TType extends string>(
  cache: ModifierCache,
  type: TType,
  id: number,
  inputs: ModifierInput[]
): Modifier<Trait[], TType> {
  const shared = cache.get(inputs[0] as object);
  if (shared !== undefined) {
    for (let i = 0; i < shared.length; i++) {
      const modifier = shared[i];
      if (sameParams(modifier.inputs!, inputs)) return modifier as Modifier<Trait[], TType>;
    }
  }
  return createSharedModifier(cache, type, id, inputs);
}

/** Shares the new modifier when its inputs are the same objects on every call. */
function createSharedModifier<TType extends string>(
  cache: ModifierCache,
  type: TType,
  id: number,
  inputs: ModifierInput[]
): Modifier<Trait[], TType> {
  // Copy first, since creating the modifier resolves the inputs in place.
  const key = inputs.length !== 0 && inputs.every(isStableParameter) ? inputs.slice() : null;
  const modifier = createModifier(type, id, inputs);
  if (key !== null) {
    modifier.inputs = key;
    modifier[$stable] = true;
    const shared = cache.get(key[0]);
    if (shared === undefined) cache.set(key[0], [modifier]);
    else shared.push(modifier);
  }
  return modifier;
}

/**
 * Sorts modifier inputs into the traits its masks read, the pairs it checks per entity and the
 * modifiers nested in it. The inputs are the caller's own argument array, so the traits are
 * resolved in place.
 */
function createModifier<TType extends string>(
  type: TType,
  id: number,
  inputs: ModifierInput[]
): Modifier<Trait[], TType> {
  let pairs: RelationPair[] | null = null;
  let modifiers: Modifier[] | null = null;
  let count = 0;

  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    if (isModifier(input)) {
      // An Or inside another Or contributes its alternatives at this position in the projection.
      if (type === 'or' && input.type === 'or') {
        inputs.splice(i, 1, ...input.traits, ...(input.pairs ?? []), ...(input.modifiers ?? []));
        i--;
        continue;
      }
      // Only Not can hold a Global. A Not that holds one tests the world too.
      if (
        assertsEnabled &&
        type !== 'not' &&
        (isWorldTerm(input) || (input.type === 'not' && input.modifiers !== null))
      ) {
        throw new Error(
          'Koota: [WORLD_TERM] Or, Added and Changed test entities and cannot test the world. Pass Global(T) or Not(Global(T)) to the query as its own term.'
        );
      }
      (modifiers ??= []).push(input);
    } else if (isRelationPair(input)) {
      if (input.target !== '*') {
        (pairs ??= []).push(input);
        continue;
      }
      // A wildcard pair is the relation's membership, which the trait masks cover.
      inputs[count++] = input.relation[$internal].trait;
    } else {
      if (assertsEnabled) assertRelationCalled(input);
      inputs[count++] = resolveTrait(input);
    }
  }
  if (count !== inputs.length) inputs.length = count;

  const traits = inputs as Trait[];
  if (type.startsWith('removed')) {
    const plain = traits.every((trait) => trait[$internal].kind === 'trait');
    if (pairs !== null || modifiers !== null || !plain) {
      throw new Error(
        'Koota: [REMOVED_TERM] Removed reads plain traits. Use onRemove for a relation, an identifier or a machine.'
      );
    }
    for (let i = 0; i < traits.length; i++) traits[i] = ensureLossTag(traits[i]);
  }
  // The type comes first in every modifier literal. A literal that starts with a computed key
  // keeps only four properties in the object.
  return {
    type,
    [$modifier]: true,
    [$stable]: false,
    id,
    traits,
    traitIds: traits.map((trait) => trait.id),
    pairs,
    modifiers,
    inputs: null,
  };
}

/** Check if a modifier is a tracking modifier (added, changed or removed) */
export function isTrackingModifier(modifier: Modifier): boolean {
  const { type } = modifier;
  return type.includes('added') || type.includes('changed') || type.includes('removed');
}

/** A Removed modifier, whose traits are the loss tags of the traits it was given. */
export function isRemovedModifier(modifier: Modifier): boolean {
  return modifier.type.startsWith('removed');
}

/** Get the tracking type from a modifier. A Removed reads when its loss tags were gained. */
export function getTrackingType(modifier: Modifier): 'add' | 'change' | null {
  const { type } = modifier;
  if (type.includes('added') || type.includes('removed')) return 'add';
  if (type.includes('changed')) return 'change';
  return null;
}

export function createAdded(): TrackingModifierFactory<'added'> {
  const id = createTrackingId();
  const type = `added-${id}` as const;
  const cache: ModifierCache = new WeakMap();

  return <T extends (TraitInput | RelationPair)[]>(
    ...inputs: T
  ): Modifier<ExtractModifierTraits<T>, `added-${number}`> => {
    return internModifier(cache, type, id, inputs) as Modifier<
      ExtractModifierTraits<T>,
      `added-${number}`
    >;
  };
}

/**
 * Removed names the traits a living entity has lost and does not hold now. A loss is recorded on
 * the entity as a tag, so the modifier reads tags and hands no value. Only a plain trait leaves
 * one. A destroyed entity is gone with everything it held, tags included.
 */
export function createRemoved(): TrackingModifierFactory<'removed'> {
  const id = createTrackingId();
  const type = `removed-${id}` as const;
  const cache: ModifierCache = new WeakMap();

  return <T extends TraitInput[]>(...inputs: T): Modifier<[], `removed-${number}`> => {
    return internModifier(cache, type, id, inputs) as Modifier<[], `removed-${number}`>;
  };
}

export function createChanged(): TrackingModifierFactory<'changed'> {
  const id = createTrackingId();
  const type = `changed-${id}` as const;
  const cache: ModifierCache = new WeakMap();

  return <T extends (TraitInput | RelationPair)[]>(
    ...inputs: T
  ): Modifier<ExtractModifierTraits<T>, `changed-${number}`> => {
    return internModifier(cache, type, id, inputs) as Modifier<
      ExtractModifierTraits<T>,
      `changed-${number}`
    >;
  };
}

const notCache: ModifierCache = new WeakMap();

/**
 * Excludes entities that hold any of the terms. A Global excludes the world instead, so a walk
 * visits nothing while the world holds one of its traits.
 */
export const Not = <T extends (TraitInput | RelationPair | GlobalModifier)[] = TraitInput[]>(
  ...inputs: T
): Modifier<ExtractModifierTraits<T>, 'not'> => {
  return internModifier(notCache, 'not', 1, inputs) as Modifier<ExtractModifierTraits<T>, 'not'>;
};

const orCache: ModifierCache = new WeakMap();

export const Or = <T extends OrParameter[]>(...params: T): OrModifier<T> => {
  return internModifier(orCache, 'or', 2, params) as unknown as OrModifier<T>;
};

let nextValueId = 0;

/** Matches the current value of one data trait without projecting it into each. */
export function Where<T extends Trait>(
  trait: T extends TagTrait ? never : T,
  predicate: ValuePredicate<T>
): Modifier<[], 'where'> {
  return trait[$internal].valueModifiers?.get(predicate) ?? createWhere(trait, predicate);
}

function createWhere(trait: Trait, predicate: ValuePredicate): WhereModifier {
  if (assertsEnabled && trait[$internal].type === 'tag') {
    throw new Error('Koota: [WHERE_TRAIT] Where requires a trait with data.');
  }
  const modifier: WhereModifier = {
    type: 'where',
    [$modifier]: true,
    [$stable]: true,
    id: nextValueId++,
    traits: [],
    traitIds: [],
    pairs: null,
    modifiers: null,
    inputs: [trait, predicate],
  };
  (trait[$internal].valueModifiers ??= new WeakMap()).set(predicate, modifier);
  return modifier;
}

export function isWhereModifier(modifier: Modifier): modifier is WhereModifier {
  return modifier.type === 'where';
}

/**
 * Requires traits of the world itself and hands each the value of every one as one more argument,
 * in the order given. A tag has no value and hands over nothing. The entities are the ones the
 * other terms match. With no other terms, each visits the world once. A walk visits nothing while
 * the world does not hold every trait. For tables, use Read(Global(T)) to read the world value
 * once per call.
 */
export function Global<T extends Trait[]>(...traits: T): GlobalModifier<T> {
  // One trait keeps its own term. Any other count is spread again, as in Read.
  if (traits.length === 1) return globalOne(traits[0]) as GlobalModifier<T>;
  return globalMany(...traits) as GlobalModifier<T>;
}

function globalOne(trait: Trait): GlobalModifier {
  return (trait[$internal].globalModifier ??= createGlobal([trait]));
}

const globalCache: ModifierCache = new WeakMap();

function globalMany(...traits: Trait[]): GlobalModifier {
  // A Global of nothing has no trait to be found under and is not shared.
  if (traits.length === 0) return createGlobal(traits);
  const shared = globalCache.get(traits[0]);
  if (shared !== undefined) {
    for (let i = 0; i < shared.length; i++) {
      if (sameParams(shared[i].inputs!, traits)) return shared[i] as GlobalModifier;
    }
  }
  const modifier = createGlobal(traits);
  if (shared === undefined) globalCache.set(traits[0], [modifier]);
  else shared.push(modifier);
  return modifier;
}

function createGlobal(traits: Trait[]): GlobalModifier {
  return {
    type: 'global',
    [$modifier]: true,
    [$stable]: true,
    id: 0,
    traits: [],
    traitIds: [],
    pairs: null,
    modifiers: null,
    inputs: traits,
    read: undefined,
  };
}

export function isGlobalModifier(modifier: Modifier): modifier is GlobalModifier {
  return modifier.type === 'global';
}

// Fractional ids keep selection keys distinct from trait ids in the ordered query hash.
function selectionModifier<T extends SelectionModifier['type']>(
  type: T,
  id: number
): Modifier<[], T> {
  return {
    type,
    [$modifier]: true,
    [$stable]: true,
    id,
    traits: [],
    traitIds: [],
    pairs: null,
    modifiers: null,
    inputs: null,
  };
}

/** Passes the current entity to each at this position without changing which entities match. */
export const Self: SelfModifier = selectionModifier('self', 0.75);

/** Passes the zero-based position in this walk. Every call to each starts at zero. */
export const Index: IndexModifier = selectionModifier('index', 0.875);

/**
 * Hands each and get the entity's row in its table as one more value, which indexes the table's
 * columns and entities. It filters nothing, so the entities are the ones the other terms match.
 * A row is local to its archetype, which the Archetype term hands over.
 */
export const Row: RowModifier = selectionModifier('row', 0.5);

/**
 * What a walk or get hands over for the Row term. The two share a name, as a class and its
 * instances do, so a callback written apart names its argument Row.
 */
export type Row = number;

/**
 * Hands each and get the archetype holding the entity. Every tables() result for those
 * rows exposes the same handle as its archetype.
 */
export const Archetype: ArchetypeModifier = selectionModifier('archetype', 0.625);
export type Archetype = ArchetypeHandle;

/**
 * Hands each the value of every term read only, in the order given. A walk does not write the
 * values back or look for changes to them, and leaves the traits' versions alone. A trait is
 * still required. The world's value of a Global is read once, before the first row.
 */
export function Read<T extends ReadTerm[]>(...terms: T): ReadModifier<T> {
  // One term is found on its trait. Any other count is spread again, which keeps the engine from
  // building the argument array for the common call.
  if (terms.length === 1) return readOne(terms[0]) as ReadModifier<T>;
  return readMany(...terms) as ReadModifier<T>;
}

// Kept to a load and a call, so V8 inlines it and drops the argument array.
function readOne(term: ReadTerm): ReadModifier {
  const read = typeof term === 'function' ? term[$internal].readModifier : term.read;
  return read ?? createReadOne(term);
}

function createReadOne(term: ReadTerm): ReadModifier {
  if (typeof term === 'function' || isSingleTerm(term)) return createRead([term]);
  return (term.read = createReadMany([term]));
}

const readCache: ModifierCache = new WeakMap();

/** Whether a term hands over one trait, which every term but a Global of several does. */
function isSingleTerm(term: ReadTerm): boolean {
  return typeof term === 'function' || term.inputs.length === 1;
}

/** A Global of several traits reads as a Global of each. */
function createReadMany(terms: ReadTerm[]): ReadModifier {
  if (terms.every(isSingleTerm)) return createRead(terms);
  const single = terms.flatMap((term): ReadTerm[] =>
    typeof term === 'function' ? [term] : term.inputs.map(globalOne)
  );
  return Read(...single);
}

function readMany(...terms: ReadTerm[]): ReadModifier {
  const shared = terms.length !== 0 ? readCache.get(terms[0]) : undefined;
  if (shared !== undefined) {
    for (let i = 0; i < shared.length; i++) {
      if (sameParams(shared[i].inputs!, terms)) return shared[i] as ReadModifier;
    }
  }
  return createReadMany(terms);
}

function createRead(terms: ReadTerm[]): ReadModifier {
  const traits = terms.filter((term) => typeof term === 'function');
  const modifier: ReadModifier = {
    type: 'read',
    [$modifier]: true,
    [$stable]: true,
    id: 0,
    traits,
    traitIds: traits.map((trait) => trait.id),
    pairs: null,
    modifiers: null,
    inputs: terms,
  };
  // A Read of nothing has no term to be found under and is not shared.
  if (terms.length === 0) return modifier;
  const first = terms[0];
  if (terms.length !== 1) {
    const shared = readCache.get(first);
    if (shared === undefined) readCache.set(first, [modifier]);
    else shared.push(modifier);
  } else if (typeof first === 'function') first[$internal].readModifier = modifier;
  else first.read = modifier;
  return modifier;
}

export function isReadModifier(modifier: Modifier): modifier is ReadModifier {
  return modifier.type === 'read';
}

// Tracking reader ids follow has, not and or.
let cursor = 3;

/**
 * Each tracking modifier instance gets its own id so queries built from it hash apart and keep
 * their own batch. The id carries no world state, a tracking query starts observing when it is
 * created and reads the current masks for what happened before.
 */
function createTrackingId() {
  return cursor++;
}
