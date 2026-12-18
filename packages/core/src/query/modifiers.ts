import { assertsEnabled } from '../build-flags';
import { $internal, $stable } from '../internal';
import { isRelationPair } from '../relation/relation';
import type { RelationPair } from '../relation/types';
import { isTraitField } from '../trait/field';
import { resolveTrait } from '../trait/trait';
import type { ExtractModifierTraits, TagTrait, Trait, TraitField, TraitInput } from '../trait/types';
import { $modifier, isModifier, isStableParameter, sameParams } from './query';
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
  TableRow,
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
      (modifiers ??= []).push(input);
    } else if (isRelationPair(input)) {
      if (input.target !== '*') {
        (pairs ??= []).push(input);
        continue;
      }
      // A wildcard pair is the relation's membership, which the trait masks cover.
      inputs[count++] = input.relation[$internal].trait;
    } else {
      if (assertsEnabled && isTraitField(input)) {
        throw new Error(
          'Koota: [FIELD_MODIFIER] Not, Or, Added and Changed take a trait, not one of its fields.'
        );
      }
      inputs[count++] = resolveTrait(input);
    }
  }
  if (count !== inputs.length) inputs.length = count;

  const traits = inputs as Trait[];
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

/** Check if a modifier is a tracking modifier (added or changed) */
export function isTrackingModifier(modifier: Modifier): boolean {
  const { type } = modifier;
  return type.includes('added') || type.includes('changed');
}

/** Get the tracking type from a modifier */
export function getTrackingType(modifier: Modifier): 'add' | 'change' | null {
  const { type } = modifier;
  if (type.includes('added')) return 'add';
  if (type.includes('changed')) return 'change';
  return null;
}

export function createAdded() {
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

export function createChanged() {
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

export const Not = <T extends (TraitInput | RelationPair)[] = TraitInput[]>(
  ...inputs: T
): Modifier<ExtractModifierTraits<T>, 'not'> => {
  return internModifier(notCache, 'not', 1, inputs) as Modifier<ExtractModifierTraits<T>, 'not'>;
};

const orCache: ModifierCache = new WeakMap();

export const Or = <T extends OrParameter[]>(...params: T): OrModifier<T> => {
  return internModifier(orCache, 'or', 2, params) as unknown as OrModifier<T>;
};

let nextValueId = 0;

/** Matches a trait or one field of it without projecting it into each. */
export function Where<T extends Trait | TraitField>(
  trait: T extends TagTrait ? never : T,
  predicate: ValuePredicate<T>
): Modifier<[], 'where'> {
  return trait[$internal].valueModifiers?.get(predicate) ?? createWhere(trait, predicate);
}

function createWhere(trait: Trait | TraitField, predicate: ValuePredicate): WhereModifier {
  if (assertsEnabled && typeof trait === 'function' && trait[$internal].type === 'tag') {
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
 * Requires a trait of the world itself and hands each its value as one more argument. A tag has
 * no value and hands over nothing. The entities are the ones the other terms match, and a walk
 * visits none of them while the world does not hold the trait. For tables, use
 * Read(Global(T)) to read the world value once per call.
 */
export function Global<T extends Trait | TraitField>(trait: T): GlobalModifier<T> {
  return (trait[$internal].globalModifier ?? createGlobal(trait)) as GlobalModifier<T>;
}

function createGlobal(trait: Trait | TraitField): GlobalModifier {
  const modifier: GlobalModifier = {
    type: 'global',
    [$modifier]: true,
    [$stable]: true,
    id: 0,
    traits: [],
    traitIds: [],
    pairs: null,
    modifiers: null,
    inputs: [trait],
  };
  trait[$internal].globalModifier = modifier;
  return modifier;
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
 * Hands each and get where the entity is stored as one more value: its table and its row there.
 * It filters nothing, so the entities are the ones the other terms match.
 */
export const Row: RowModifier = selectionModifier('row', 0.5);

/**
 * What a walk or get hands over for the Row term. The two share a name, as a class and its
 * instances do, so a callback written apart names its argument Row.
 */
export type Row = TableRow;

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

function readOne(term: ReadTerm): ReadModifier {
  const read =
    typeof term === 'function' || isTraitField(term)
      ? term[$internal].readModifier
      : term.inputs[0][$internal].globalReadModifier;
  return read ?? createRead([term]);
}

const readCache: ModifierCache = new WeakMap();

function readMany(...terms: ReadTerm[]): ReadModifier {
  const shared = terms.length !== 0 ? readCache.get(terms[0]) : undefined;
  if (shared !== undefined) {
    for (let i = 0; i < shared.length; i++) {
      if (sameParams(shared[i].inputs!, terms)) return shared[i] as ReadModifier;
    }
  }
  return createRead(terms);
}

function createRead(terms: ReadTerm[]): ReadModifier {
  const traits: Trait[] = [];
  for (const term of terms) {
    if (typeof term === 'function') traits.push(term);
    else if (isTraitField(term)) traits.push(term.trait);
  }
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
  } else if (typeof first === 'function' || isTraitField(first)) {
    first[$internal].readModifier = modifier;
  } else first.inputs[0][$internal].globalReadModifier = modifier;
  return modifier;
}

export function isReadModifier(modifier: Modifier | TraitField): modifier is ReadModifier {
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
