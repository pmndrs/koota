// Keeps the build flags first in the bundle. See build-flags.
import './build-flags';
export type { DefinitionMeta } from './meta';
export { $internal } from './internal';
export { machine } from './machine/machine';
export type {
  Machine,
  MachineOptions,
  MachineStates,
  MachineStateInput,
  TransitionSubscriber,
} from './machine/types';
export { createActions } from './actions/actions';
export type { Actions, ActionsInitializer, ActionRecord } from './actions/actions';
export { system } from './system/system';
export type { System } from './system/types';
export type { Entity, EntityMethods, Register } from './entity/types';
export { getEntityId, unpackEntity } from './entity/handle';
export {
  createAdded,
  createChanged,
  createRemoved,
  Archetype,
  Global,
  Index,
  Not,
  Or,
  Read,
  Read as R,
  Row,
  Self,
  Where,
} from './query/modifiers';
export { $modifier, $query, query } from './query/query';
export { IsExcluded } from './query/terms';
export type { Columns, ReadonlyColumns, PageStoresFromParameters } from './query/types';
export type {
  IsNotModifier,
  Modifier,
  Query,
  RemovedModifierFactory,
  TrackingModifierFactory,
  QueryParameter,
  QueryView,
  QuerySubscriber,
  QueryUnsubscriber,
  QueryHash,
  ValuePredicate,
  ArchetypeModifier,
  GlobalModifier,
  IndexModifier,
  ReadModifier,
  ReadTerm,
  RowModifier,
  SelfModifier,
} from './query/types';
export { $identifier, $identifierPair, identifier } from './identifier/identifier';
export type {
  Identifier,
  IdentifierKey,
  IdentifierOptions,
  IdentifierPair,
} from './identifier/types';
export { $relation, $relationPair, relation } from './relation/relation';
export { ordered, isOrderedTrait } from './relation/ordered';
export type {
  InstancesFromParameters,
  EntityComparator,
  EntityView,
  OrderedView,
  MutableOrderedView,
  SortKeySelector,
} from './view/types';
export type {
  OrderedRelation as OrderedTrait,
  Relation,
  RelationPair,
  RelationTarget,
} from './relation/types';
export { record } from './trait/record';
export { trait } from './trait/trait';
export { fromStandardSchema } from './storage/from-standard-schema';
export { required } from './storage/schema';
export { setColumnStagger } from './storage/columns';
export {
  f16,
  f32,
  f64,
  i8,
  i16,
  i32,
  u8,
  u16,
  u32,
  type NumericDescriptor as NumericField,
} from './storage/numeric';
export type {
  ConfigurableTrait,
  ExtractSchema,
  Cursor,
  IsTag,
  ReadonlyCursor,
  SetTraitCallback,
  TagTrait,
  Trait,
  TraitOut,
  TraitInit,
  TraitRecord,
  TraitTuple,
  TraitValue,
} from './trait/types';
export type {
  AoSFactory,
  Norm,
  ReadonlyTupleCursor,
  RequiredField,
  ResizableTable,
  RowSchema,
  Schema,
  Store,
  StoreType,
  Table,
  TraitStorage,
  TupleCursor,
} from './storage/types';
export type { World } from './world/types';
export { createWorld } from './world/world';
// Last, so the modules it draws on load in the order the rest of this file sets.
export { $compiler } from './compiler';
