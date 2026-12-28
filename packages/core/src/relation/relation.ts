import type { Entity } from '../entity/types';
import { $internal, $querySnapshot, $stable, isStable } from '../internal';
import { insertTrait } from '../trait/registry';
import { createTraitDefinition, pairTraitAccessors } from '../trait/trait';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { isRelationQuiet, releaseDyingPairs } from './pairs';
import { createPairRecordAccessors } from './record-accessors';
import type {
  Relation,
  RelationDefinition,
  RelationPair,
  RelationRecord,
  RelationStore,
} from './types';

export const $relationPair = Symbol.for('relationPair');
export const $relation = Symbol.for('relation');
export const $orderedTargetsTrait = Symbol.for('orderedTargetsTrait');

/**
 * A relation called with an entity, which code does for every pair it touches. The mark of a pair
 * is on the prototype, so making one is three plain writes. In a literal with a computed key each
 * field is a call into the engine until the code around it is fully optimized.
 */
class TargetPair<T extends Trait> {
  declare readonly [$relationPair]: true;
  declare readonly relation: Relation<T>;
  declare readonly target: Entity;
  declare readonly params: RelationPair<T>['params'];

  constructor(relation: Relation<T>, target: Entity, params: RelationPair<T>['params']) {
    this.relation = relation;
    this.target = target;
    this.params = params;
  }

  static {
    Object.defineProperty(this.prototype, $relationPair, { value: true });
  }
}

function createRelation<S extends RelationStore = Record<string, never>>(
  definition: RelationDefinition<S> & { exclusive: true }
): Relation<Trait<RelationRecord<S>>, true>;
function createRelation<S extends RelationStore = Record<string, never>>(
  definition?: RelationDefinition<S> & { exclusive?: false }
): Relation<Trait<RelationRecord<S>>, false>;
function createRelation<S extends RelationStore = Record<string, never>>(
  definition?: RelationDefinition<S>
): Relation<Trait<RelationRecord<S>>>;
function createRelation<S extends RelationStore = Record<string, never>>(
  definition?: RelationDefinition<S>
): Relation<Trait<RelationRecord<S>>> {
  const relationTrait = createTraitDefinition(
    definition?.store ?? ({} as S),
    'relation',
    pairTraitAccessors
  ) as unknown as Trait<RelationRecord<S>>;
  const traitCtx = relationTrait[$internal];

  let autoDestroy: 'source' | 'target' | false = false;
  if (definition?.autoDestroy === 'orphan' || definition?.autoDestroy === 'source') {
    autoDestroy = 'source';
  } else if (definition?.autoDestroy === 'target') {
    autoDestroy = 'target';
  }

  if (definition?.autoRemoveTarget) {
    console.warn("Koota: 'autoRemoveTarget' is deprecated. Use 'autoDestroy: \"orphan\"' instead.");
    autoDestroy = 'source';
  }

  const relationCtx = {
    trait: relationTrait,
    exclusive: definition?.exclusive ?? false,
    sharedTargets: undefined,
    sharedTargetPageCount: 0,
    autoDestroy,
    ordersSources: autoDestroy === 'source',
    scopedIdentifiers: undefined,
    records: undefined,
  };

  // A wildcard pair holds nothing of its own, so every call returns this one. It has four
  // properties and no more. A literal that starts with a computed key keeps four in the object,
  // and a fifth would move out along with the identity hash that every lookup keyed by this pair
  // reads.
  const wildcard: RelationPair<Trait<RelationRecord<S>>> = {
    [$relationPair]: true,
    [$stable]: true,
    relation: relationFn as unknown as Relation<Trait<RelationRecord<S>>>,
    target: '*',
  };

  // Pairs whose target terms are the same objects on every call, listed under the first term.
  const targetQueryPairs = new WeakMap<object, RelationPair<Trait<RelationRecord<S>>>[]>();

  function relationFn(...args: any[]): RelationPair<Trait<RelationRecord<S>>> {
    let firstArg = args[0];
    if (firstArg === '*') return wildcard;

    if (typeof firstArg === 'number') {
      return new TargetPair(relation, firstArg as Entity, args[1]);
    }

    if (firstArg === undefined) throw Error('Relation target is undefined');

    // A cached pair must keep the same target even when its query declaration changes.
    const snapshot = firstArg[$querySnapshot];
    if (snapshot) {
      firstArg = snapshot;
      args[0] = snapshot;
    }

    // Anything but an entity or the wildcard names the target by terms a query will read. The
    // relation keeps them as written and never looks inside. It only shares one pair between
    // calls whose terms are the same stable objects, so a query written inline is found again.
    const shared = targetQueryPairs.get(firstArg);
    if (shared !== undefined) {
      for (let i = 0; i < shared.length; i++) {
        if (sameTerms(shared[i].targetQuery!, args)) return shared[i];
      }
    }
    const stable = args.every(isStable);
    const pair: RelationPair<Trait<RelationRecord<S>>> = {
      [$relationPair]: true,
      [$stable]: stable,
      relation: relationFn as unknown as Relation<Trait<RelationRecord<S>>>,
      targetQuery: args,
    };
    if (stable) {
      if (shared === undefined) targetQueryPairs.set(firstArg, [pair]);
      else shared.push(pair);
    }
    return pair;
  }

  const relation = Object.assign(relationFn, {
    [$internal]: relationCtx,
  }) as Relation<Trait<RelationRecord<S>>>;

  Object.defineProperty(relation, $relation, {
    value: true,
    writable: false,
    enumerable: false,
    configurable: false,
  });

  traitCtx.relation = relation;
  traitCtx.onRegister = registerRelation;
  traitCtx.isQuiet = isRelationQuiet;
  traitCtx.release = releaseDyingPairs;

  return relation;
}

function registerRelation(ctx: WorldContext, instance: TraitInstance) {
  const { type, relation } = instance.context;
  const relationCtx = relation![$internal];
  relationCtx.records ??= createPairRecordAccessors(instance.schema, type, relationCtx.exclusive);
  insertTrait(ctx.relations, instance);
}

export const relation = createRelation;

/** Whether two lists of target terms hold the same objects in the same order. */
function sameTerms(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export /* @inline @pure */ function isRelationPair(value: unknown): value is RelationPair {
  return !!(value as RelationPair | null | undefined)?.[$relationPair];
}

/** A relation is the function that makes its pairs, so an uncalled one can stand in for a term. */
export function assertRelationCalled(term: object): void {
  if ($relation in term) {
    throw new Error(
      "Koota: [RELATION_TARGET] A relation in a query needs a target. Call it with '*' to match any target."
    );
  }
}
