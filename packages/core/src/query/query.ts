import { isIdentifierPair } from '../identifier/identifier';
import { $internal, $stable, isStable } from '../internal';
import { isRelationPair } from '../relation/relation';
import type { Relation, RelationPair } from '../relation/types';
import { isTraitField } from '../trait/field';
import type { Trait } from '../trait/types';
import type {
  GlobalModifier,
  Modifier,
  Query,
  QueryHash,
  QueryParameter,
  ReadTerm,
  SelectionModifier,
} from './types';

let queryId = 0;

// Parameter order determines projection. Queries with the same membership share a world instance.
const queries = new Map<string, Query<any>>();
const queryIds = new Map<string, number>();

export function createQuery<T extends QueryParameter[]>(...parameters: T): Query<T> {
  const key = createQueryHash(parameters, 0, true);
  const existing = queries.get(key);
  if (existing) return existing as Query<T>;

  const hash = createQueryHash(parameters);
  let id = queryIds.get(hash);
  if (id === undefined) queryIds.set(hash, (id = queryId++));

  // A plain key comes first. A literal that starts with a computed key keeps only four
  // properties in the object.
  const query = Object.freeze({
    id,
    [$query]: true,
    [$stable]: true,
    hash,
    parameters,
  }) as Query<T>;

  queries.set(key, query);

  return query;
}

export const $modifier = Symbol('modifier');
export const $parameters = Symbol.for('parameters');
export const $query = Symbol.for('queryRef');

const MODIFIER_FACTOR = 100000;
const RELATION_FACTOR = 10000000;
const RELATION_OFFSET = 5000000;
// Offset for target-query relation pairs so they don't collide with concrete target encodings.
const RELATION_QUERY_OFFSET = 9000000;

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
    return relationId * RELATION_FACTOR + ensureQueryHashId(subHash) + RELATION_QUERY_OFFSET;
  }

  const target = pair.target;
  const targetId = typeof target === 'number' ? target : -1;
  return relationId * RELATION_FACTOR + targetId + RELATION_OFFSET;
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

/** Fields have negative ordered keys. A global field is always read only. */
function globalKey(term: GlobalModifier, read: boolean) {
  const input = term.inputs[0];
  return isTraitField(input) ? -1.5 - input.id : input.id + (read ? 0.1875 : 0.125);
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
          relationId * RELATION_FACTOR + ensureQueryHashId(subHash) + RELATION_QUERY_OFFSET;
        continue;
      }

      const target = param.target;
      const targetId = typeof target === 'number' ? target : -1;
      sortBuf[cursor++] = relationId * RELATION_FACTOR + targetId + RELATION_OFFSET;
      continue;
    }

    // Fields require their owner and select their own column.
    if (isTraitField(param)) {
      sortBuf[cursor++] = ordered ? -1 - param.id : param.trait.id;
      continue;
    }
    // A global selects data and joins no membership, so only the ordered key names it.
    if (param.type === 'global') {
      if (ordered) sortBuf[cursor++] = globalKey(param as GlobalModifier, false);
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
      const terms = param.inputs as readonly ReadTerm[];
      for (let j = 0; j < terms.length; j++) {
        const term = terms[j];
        if (typeof term === 'function') sortBuf[cursor++] = ordered ? term.id + 0.0625 : term.id;
        else if (isTraitField(term)) sortBuf[cursor++] = ordered ? -1 - term.id : term.trait.id;
        else if (ordered) sortBuf[cursor++] = globalKey(term, true);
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
    isModifier(param) && (param.type === 'row' || param.type === 'self' || param.type === 'index')
  );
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
  return createQuery(...(terms as QueryParameter[]));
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
