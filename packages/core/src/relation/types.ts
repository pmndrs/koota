import type { Entity } from '../entity/types';
import type { Identifier, IdentifierScoping } from '../identifier/types';
import type { $internal, $stable } from '../internal';
import type { DefinitionMeta } from '../meta';
import type { Query, QueryParameter } from '../query/types';
import type {
  AoSFactory,
  CheckTuples,
  Norm,
  RequiredField,
  ResizableTable,
  RowColumns,
  RowSchema,
  Schema,
  RelationSchema,
} from '../storage/types';
import type { Trait, TraitInit } from '../trait/types';
import type { MutableOrderedView } from '../view/types';
import type {
  addPairToArchetypes,
  canBatchRemovePair,
  preparePairBatch,
  removePairFromArchetypes,
} from './pair-batch';
import type { $orderedTargetsTrait, $relation, $relationPair } from './relation';

export type RelationTarget = Entity | '*';
/** Handles of an exclusive relation or target lists of any other. */
export type RelationTargetPage = Int32Array | (Entity[] | undefined)[];
export type RelationTargetPages = (RelationTargetPage | undefined)[];

/**
 * The store values a pair takes on add. Required fields must be present and the rest fall back to
 * defaults. A factory store lays the values over its own record, and a required store takes the
 * record itself. A table starts empty.
 */
type RelationInit<T extends Trait = Trait> =
  T extends Trait<infer S extends Schema>
    ? S extends RequiredField
      ? ReturnType<S>
      : S extends AoSFactory
        ? ReturnType<S> extends ResizableTable
          ? never
          : Partial<ReturnType<S>>
        : TraitInit<S>
    : never;

interface ConcreteRelationPair<
  T extends Trait = Trait,
  Exclusive extends boolean = boolean,
  Target extends RelationTarget = RelationTarget,
> {
  readonly [$relationPair]: true;
  readonly [$stable]?: boolean;
  readonly relation: Relation<T, Exclusive>;
  readonly target: Target;
  readonly targetQuery?: undefined;
  readonly params?: RelationInit<T>;
}

/**
 * A relation called with anything but an entity or the wildcard. The target is named by terms
 * for a query to read, kept as they were written: one query, or a list of query parameters. The
 * relation never looks inside them.
 */
export interface QueryRelationPair<T extends Trait = Trait, Exclusive extends boolean = boolean> {
  readonly [$relationPair]: true;
  readonly [$stable]?: boolean;
  readonly relation: Relation<T, Exclusive>;
  readonly target?: undefined;
  readonly targetQuery: readonly unknown[];
  readonly params?: undefined;
}

/** A pair represents a relation + target combination */
export type RelationPair<T extends Trait = Trait> = ConcreteRelationPair<T> | QueryRelationPair<T>;

/**
 * A pair that add accepts. A pair names its relation and target for reads and queries too, so
 * only add needs the values. When the store has a required field the pair must carry them.
 */
export type ConfigurablePair<T extends Trait = Trait> =
  | (RelationPair<T> & {
      readonly relation: {
        readonly [$internal]: {
          readonly trait: { readonly [$internal]: { readonly required: false } };
        };
      };
    })
  | (ConcreteRelationPair<T> & { readonly params: object });

type RelationCall<T extends Trait, Exclusive extends boolean> = {
  (
    target: '*',
    params: RelationInit<T>
  ): ConcreteRelationPair<T, Exclusive, '*'> & {
    readonly params: RelationInit<T>;
  };
  (
    target: Entity,
    params: RelationInit<T>
  ): ConcreteRelationPair<T, Exclusive, Entity> & {
    readonly params: RelationInit<T>;
  };
  (
    target: RelationTarget,
    params: RelationInit<T>
  ): ConcreteRelationPair<T, Exclusive> & {
    readonly params: RelationInit<T>;
  };
  (target: '*', params?: RelationInit<T>): ConcreteRelationPair<T, Exclusive, '*'>;
  (target: Entity, params?: RelationInit<T>): ConcreteRelationPair<T, Exclusive, Entity>;
  (target: RelationTarget, params?: RelationInit<T>): ConcreteRelationPair<T, Exclusive>;
  (targetQuery: Query<QueryParameter[]>): QueryRelationPair<T, Exclusive>;
  (...targetQuery: [QueryParameter, ...QueryParameter[]]): QueryRelationPair<T, Exclusive>;
};

export type Relation<T extends Trait = Trait, Exclusive extends boolean = boolean> = {
  readonly meta?: DefinitionMeta;
  readonly [$relation]: true;
  [$internal]: {
    trait: T;
    exclusive: Exclusive;
    /** Forward target pages of worlds that share entity ids. */
    sharedTargets: RelationTargetPages | undefined;
    sharedTargetPageCount: number;
    autoDestroy: 'orphan' | 'target' | false;
    /**
     * Whether the order of the sources of a target shows. A cascade destroys the newest first and an
     * ordered trait collects them as they came. Worlds then list them from the first pair. Those of
     * any other relation are listed once somebody asks.
     */
    ordersSources: boolean;
    scopedIdentifiers: Identifier[] | undefined;
    /** Set with the first identifier this relation scopes. */
    scoping: IdentifierScoping | undefined;
    /** Undefined without a store. Compiled when a world first registers the relation. */
    records: PairRecordAccessors | undefined;
    // What a query calls to change the pair of whole archetypes at once. The definition carries
    // it, so a program that declares no relation bundles none of that code.
    prepareBatch: typeof preparePairBatch;
    addToArchetypes: typeof addPairToArchetypes;
    canBatchRemove: typeof canBatchRemovePair;
    removeFromArchetypes: typeof removePairFromArchetypes;
  };
} & RelationCall<T, Exclusive>;

export interface OrderedRelation<T extends Trait = Trait> extends Trait<
  () => MutableOrderedView<[]>
> {
  [$orderedTargetsTrait]: {
    relation: Relation<T>;
  };
}

/** What a pair stores. In brackets, a schema describes a row of a table that the pair owns. */
export type RelationStore = RelationSchema | readonly [RowSchema];

export type RelationRecord<S extends RelationStore> = S extends readonly [infer R extends RowSchema]
  ? () => ResizableTable<RowColumns<Norm<R>>>
  : S;

export type RelationDefinition<S extends RelationStore> = {
  exclusive?: boolean;
  autoDestroy?: 'orphan' | 'target';
  store?: S & (S extends readonly [infer R] ? readonly [CheckTuples<R>] : CheckTuples<S>);
};

/**
 * How a relation reads and writes the records of its pairs. The store is the one of a world's
 * instance and the index is where the target sits among those of the source. An exclusive relation
 * has one record per source and no use for the index.
 */
export interface PairRecordAccessors {
  /** The defaults are constants, so a record of them runs no user code. */
  readonly direct: boolean;
  /** Write the record of a new pair. A default that throws leaves the store as it was. */
  init(store: any, eid: number, index: number, value: Record<string, unknown> | undefined): void;
  /** Write the fields a value has. A store factory's record is replaced. */
  set(store: any, eid: number, index: number, value: Record<string, unknown>): void;
  get(store: any, eid: number, index: number): unknown;
  /** Read like get, but fill a record of the caller. */
  getInto(store: any, eid: number, index: number, out: Record<string, unknown>): unknown;
  /** Drop one record. The last one moves into the gap. */
  remove(store: any, eid: number, index: number, last: number): void;
  /** Drop every record of a source, which may have none. */
  clear(store: any, eid: number): void;
}

/**
 * The sources of one target, tagged with the handle of that target. The revision advances
 * whenever a source comes or goes.
 */
export type RelationSources = Entity[] & { target?: Entity; revision: number };
/** The sources of every target, by the page and the offset of the target's id. */
export type RelationSourcePages = ((RelationSources | undefined)[] | undefined)[];
