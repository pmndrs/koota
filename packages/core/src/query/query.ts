import { isIdentifierPair } from '../identifier/identifier';
import { $internal, $stable, isStable } from '../internal';
import { isRelationPair } from '../relation/relation';
import type { Relation, RelationPair } from '../relation/types';
import type { Trait } from '../trait/types';
import type { Modifier, Query, QueryHash, QueryParameter, SelectionModifier } from './types';

let queryId = 0;

// Parameter order determines projection. Queries with the same membership share a world instance.
const queries = new Map<string, Query<any>>();
const queryIds = new Map<string, number>();

export function query<T extends QueryParameter[]>(...parameters: T): Query<T> {
  const key = createQueryHash(parameters, 0, true);
  const existing = queries.get(key);
  if (existing) return existing as Query<T>;

  const hash = createQueryHash(parameters);
  let id = queryIds.get(hash);
  if (id === undefined) queryIds.set(hash, (id = queryId++));

  // A plain key comes first. A literal that starts with a computed key keeps only four
  // properties in the object.
  const definition = Object.freeze({
    id,
    [$query]: true,
    [$stable]: true,
    hash,
    parameters,
  }) as Query<T>;

  queries.set(key, definition);

  return definition;
}

/**
 * Parameter lists that belong to one place in the code. A view made for one is never handed to
 * another list of the same terms, so the walk compiled for it only ever sees that place's callback.
 * V8 inlines a callback into a walk while the walk has seen no other.
 */
export const ownParameters = new WeakSet<QueryParameter[]>();

/**
 * A parameter list of its own for a selection. The Vite plugin makes one for each selection of
 * fixed terms it finds used where it is written.
 */
export function createOwnParameters<T extends QueryParameter[]>(...parameters: T): T {
  ownParameters.add(parameters);
  return parameters;
}

/**
 * The query of the terms given, with a parameter list of its own. The Vite plugin makes
 * one for each walk it finds written out with its query.
 */
export function createOwnQuery<T extends QueryParameter[]>(...parameters: T): Query<T> {
  const { id, hash } = query(...parameters);
  ownParameters.add(parameters);
  return Object.freeze({ id, [$query]: true, [$stable]: true, hash, parameters }) as Query<T>;
}

export const $modifier = Symbol('modifier');
export const $parameters = Symbol.for('parameters');
export const $query = Symbol.for('queryRef');

const MODIFIER_FACTOR = 100000;
// A pair's key is negative, which no key of a trait or a modifier is. Each relation has a span of
// keys of its own. The first are for targets, one for every handle read as an unsigned number,
// where the handle no entity has stands for any target. Those after them are for target queries.
const RELATION_SPAN = 2 ** 34;
const TARGET_QUERY_OFFSET = 2 ** 32;

// Reuse the numeric buffer to avoid allocating one per call.
const sortBuf = new Float64Array(1024);

// Maps a sub-query hash string to a stable numeric id for encoding in the Float64Array.
let nextQueryId = 1;
const queryHashToId = new Map<string, number>();

function ensureQueryHashId(hash: string): number {
  let id = queryHashToId.get(hash);
  if (id === undefined) {
    id = nextQueryId++;
    queryHashToId.set(hash, id);
  }
  return id;
}

/**
 * Key for a pair inside a modifier, the same key a pair parameter gets. Pair parameters compute
 * theirs in place, since a call there slows every relation query lookup.
 */
function hashModifierPair(pair: RelationPair, cursor: number): number {
  const relationId = (pair.relation as Relation<Trait>)[$internal].trait.id;

  if (pair.targetQuery) {
    const subHash = hashTargetTerms(pair.targetQuery, cursor);
    return -(relationId * RELATION_SPAN + TARGET_QUERY_OFFSET + ensureQueryHashId(subHash)) - 1;
  }

  const target = pair.target;
  const targetId = typeof target === 'number' ? target : -1;
  return -(relationId * RELATION_SPAN + (targetId >>> 0)) - 1;
}

/** Keep each Or together when sorting query terms. Only the ordered key preserves projection order. */
function hashOr(param: Modifier, cursor: number, ordered: boolean): string {
  const keys = param.traitIds.map((id) => `t${id}`);
  if (param.pairs !== null) {
    for (const pair of param.pairs) keys.push(`p${hashModifierPair(pair, cursor)}`);
  }
  if (param.modifiers !== null) {
    for (const branch of param.modifiers) {
      if (branch.type === 'where') {
        keys.push(`w${branch.id}`);
      } else {
        // Not, Added and Changed each require all their inputs together.
        const inputs = branch.traitIds.map((id) => `t${id}`);
        if (branch.pairs !== null) {
          for (const pair of branch.pairs) inputs.push(`p${hashModifierPair(pair, cursor)}`);
        }
        keys.push(`${branch.id}[${inputs.sort().join(',')}]`);
      }
    }
  }
  return (ordered ? keys : keys.sort()).join(',');
}

export const createQueryHash = (
  parameters: readonly QueryParameter[],
  base = 0,
  ordered = false
): QueryHash => {
  let cursor = base;
  let identifier: string | undefined;
  let identifiers: string[] | undefined;
  let modifierKeys: string[] | undefined;

  for (let i = 0; i < parameters.length; i++) {
    const param = parameters[i];

    // Traits are the common case and need no modifier or relation checks.
    if (typeof param === 'function') {
      sortBuf[cursor++] = param.id;
      continue;
    }

    if (isIdentifierPair(param)) {
      const key = param.target;
      const value = `${param.identifier.id}:${typeof key === 'string' ? 's' : 'n'}:${key}`;
      if (identifier === undefined) identifier = value;
      else (identifiers ??= [identifier]).push(value);
      continue;
    }

    if (isRelationPair(param)) {
      const relationId = (param.relation as Relation<Trait>)[$internal].trait.id;

      if (param.targetQuery) {
        // Hash inline filters after the entries already written by this query.
        // The recursive call only reads the filter array.
        const subHash = hashTargetTerms(param.targetQuery, cursor);
        sortBuf[cursor++] =
          -(relationId * RELATION_SPAN + TARGET_QUERY_OFFSET + ensureQueryHashId(subHash)) - 1;
        continue;
      }

      const target = param.target;
      const targetId = typeof target === 'number' ? target : -1;
      sortBuf[cursor++] = -(relationId * RELATION_SPAN + (targetId >>> 0)) - 1;
      continue;
    }

    // A global selects data and joins no membership, so only the ordered key names it.
    if (param.type === 'global') {
      const traits = param.inputs as readonly Trait[];
      for (let j = 0; ordered && j < traits.length; j++) sortBuf[cursor++] = traits[j].id + 0.125;
      continue;
    }
    // Only the ordered key distinguishes selections with the same membership.
    if (isSelectionModifier(param)) {
      if (ordered) sortBuf[cursor++] = param.id;
      continue;
    }
    // A read term joins the membership the bare term joins. The ordered key sets it apart, since
    // it hands the walk another kind of value.
    if (param.type === 'read') {
      const terms = param.inputs as readonly (Trait | Modifier)[];
      for (let j = 0; j < terms.length; j++) {
        const term = terms[j];
        if (typeof term === 'function') sortBuf[cursor++] = ordered ? term.id + 0.0625 : term.id;
        else if (ordered) sortBuf[cursor++] = (term.inputs![0] as Trait).id + 0.1875;
      }
      continue;
    }
    if (param.type === 'or') {
      // Record the position among projected terms as well as the order of consecutive groups.
      const position = ordered ? cursor - base : '';
      (modifierKeys ??= []).push(`or${position}[${hashOr(param, cursor, ordered)}]`);
      continue;
    }
    if (param.type === 'where') {
      sortBuf[cursor++] = param.id + 0.25;
      continue;
    }
    for (let j = 0; j < param.traitIds.length; j++) {
      sortBuf[cursor++] = param.id * MODIFIER_FACTOR + param.traitIds[j];
    }
    // A world trait a Not forbids gates the walk and joins no membership either.
    if (ordered && param.modifiers !== null) {
      const absent = forbiddenWorldTraits(param);
      for (let j = 0; j < absent.length; j++) sortBuf[cursor++] = absent[j].id + 0.3125;
    }

    if (param.pairs !== null) {
      for (const pair of param.pairs) {
        (modifierKeys ??= []).push(`${param.id}:${hashModifierPair(pair, cursor)}`);
      }
    }
  }

  let hash = '';
  if (cursor === base + 1) hash = `${sortBuf[base]}`;
  else if (cursor > base + 1) {
    const keys = sortBuf.subarray(base, cursor);
    hash = (ordered ? keys : keys.sort()).join(',');
  }

  if (modifierKeys !== undefined) {
    hash += `~${(ordered ? modifierKeys : modifierKeys.sort()).join(',')}`;
  }

  // Type, namespace and length keep scalar keys unambiguous.
  if (identifiers) {
    identifiers.sort();
    for (let i = 0; i < identifiers.length; i++)
      hash += `|${identifiers[i].length}:${identifiers[i]}`;
  } else if (identifier !== undefined) {
    hash += `|${identifier.length}:${identifier}`;
  }
  // No membership terms leaves every entity, unless the terms name only the world.
  if (!ordered && hash === '' && namesOnlyWorld(parameters)) return 'world';
  return hash;
};

/**
 * Check if a value is a Query
 */
export /* @inline @pure */ function isQuery(value: unknown): value is Query<any> {
  return !!(value as Query | null | undefined)?.[$query];
}

/** These terms supply arguments without adding membership conditions. */
export function isSelectionModifier(param: QueryParameter): param is SelectionModifier {
  return (
    isModifier(param) &&
    (param.type === 'row' ||
      param.type === 'archetype' ||
      param.type === 'self' ||
      param.type === 'index')
  );
}

/** Global terms concern the world and say nothing about entities. */
export function isWorldTerm(param: QueryParameter): boolean {
  if (!isModifier(param)) return false;
  if (param.type === 'global') return true;
  if (param.traits.length !== 0) return false;
  return (
    param.type === 'read' ||
    (param.type === 'not' && param.pairs === null && param.modifiers !== null)
  );
}

/** The world traits a Not forbids, which are the traits of the Globals in it. */
export function forbiddenWorldTraits(not: Modifier): Trait[] {
  if (not.modifiers === null) return [];
  return not.modifiers.flatMap((term) =>
    term.type === 'global' ? (term.inputs as readonly Trait[]) : []
  );
}

/**
 * Whether every term is a Global. Such a query names no entities. It matches none, and each
 * visits the world once.
 */
export function namesOnlyWorld(parameters: readonly QueryParameter[]): boolean {
  let named = false;
  for (let i = 0; i < parameters.length; i++) {
    const param = parameters[i];
    if (!isWorldTerm(param)) return false;
    if ((param as Modifier).inputs!.length !== 0) named = true;
  }
  return named;
}

export /* @inline @pure */ function isModifier(param: unknown): param is Modifier {
  return !!(param as Modifier | null | undefined)?.[$modifier];
}

/**
 * The query a pair's target terms stand for. A relation keeps the terms as they were written, one
 * query or a list of parameters, and this is where they are read.
 */
export function resolveTargetQuery(terms: readonly unknown[]): Query<QueryParameter[]> {
  if (isQuery(terms[0])) {
    if (terms.length > 1) throw Error('Query relations do not accept additional parameters.');
    return terms[0];
  }
  return query(...(terms as QueryParameter[]));
}

/** The hash of a pair's target terms, without making the query they stand for. */
function hashTargetTerms(terms: readonly unknown[], cursor: number): string {
  const first = terms[0];
  return isQuery(first) ? first.hash : createQueryHash(terms as QueryParameter[], cursor);
}

export { isStable as isStableParameter };

/** Compares two parameter lists entry by entry, by identity. */
export function sameParams(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
