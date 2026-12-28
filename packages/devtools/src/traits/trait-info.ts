import {
  $internal,
  IsExcluded,
  isOrderedTrait,
  type Machine,
  type Relation,
  type StoreType,
  type Trait,
  type TraitStorage,
  type World,
} from '@koota/core';
import { devtoolsTraits } from '../tags/traits';
import type { Source } from '../source/source';

/** What a trait is to the reader. Plain traits go by the layout of their data. */
export type TraitType = StoreType | 'rel' | 'id' | 'fsm';

/** The traits the app uses in the world. */
export function readTraits(world: World): Trait[] {
  return [...world.traits].filter((trait) => !devtoolsTraits.has(trait));
}

export function getTraitRelation(trait: Trait): Relation<Trait> | null {
  return trait[$internal].relation;
}

/** Whether the trait is one of the states of a machine, not the machine itself. */
export function isMachineState(trait: Trait): boolean {
  const { machine } = trait[$internal];
  return machine !== undefined && machine.trait !== trait;
}

export function getTraitType(trait: Trait): TraitType {
  const { kind, type } = trait[$internal];
  if (kind === 'relation') return 'rel';
  if (kind === 'identifier') return 'id';
  if (kind === 'machine' && !isMachineState(trait)) return 'fsm';
  return type;
}

/** The key a machine declares a state under. */
export function getStateName(trait: Trait): string {
  const { states } = trait[$internal].machine!.trait as unknown as Machine;
  return Object.keys(states).find((key) => states[key] === trait) ?? `State#${trait.id}`;
}

/** The koota Vite plugin names each declaration. States are often declared inside their machine. */
export function getTraitName(trait: Trait): string {
  if (trait.meta) return trait.meta.name;
  if (trait === IsExcluded) return 'IsExcluded';
  if (isMachineState(trait)) {
    const machine = trait[$internal].machine!.trait;
    return `${getTraitName(machine)}.${getStateName(trait)}`;
  }

  const prefix = {
    trait: 'Trait',
    relation: 'Relation',
    identifier: 'Identifier',
    machine: 'Machine',
  };
  return `${prefix[trait[$internal].kind]}#${trait.id}`;
}

export function getTraitSource(trait: Trait): Source | undefined {
  return trait.meta?.source;
}

/**
 * Where the world keeps a trait. One that declares no storage starts in the tables, and the world
 * moves it out when it is added and removed too often or splits its entities too finely. The state
 * of a machine is always outside of them.
 */
export function getTraitStorage(world: World, trait: Trait): TraitStorage | 'moved to sparse' {
  if (isMachineState(trait)) return 'sparse';
  const instance = world[$internal].traitInstances[trait.id];
  if (instance === undefined) return trait.storage;
  if (instance.splits) return 'table';
  return instance.context.pinned ? 'sparse' : 'moved to sparse';
}

/** A required field has no default, so the trait cannot be added without a value for it. */
export function isTraitRequired(trait: Trait): boolean {
  return trait[$internal].required;
}

/** What the trait stores for an entity, by column. A tag stores nothing and an object is stored whole. */
export function getTraitColumns(trait: Trait): string[] {
  return trait[$internal].type === 'aos' ? ['object'] : getSchemaKeys(trait);
}

export function getSchemaKeys(trait: Trait): string[] {
  if (trait[$internal].type !== 'soa') return [];
  return Object.keys(trait.schema);
}

/** Whether a field always holds the same few values, such as a position. */
export function isTupleField(trait: Trait, key: string): boolean {
  const field = (trait.schema as Record<string, unknown>)[key];
  // A typed field holds its default. Its class is not published, so the panel cannot ask for it.
  const value = (field as { value?: unknown } | null | undefined)?.value ?? field;
  return Array.isArray(value) && value.length > 0;
}

/**
 * Tags carry no data, and links and terms are shown by what they lead to. AoS values are opaque
 * objects that can always be inspected.
 */
export function hasInspectableData(trait: Trait): boolean {
  const { kind, type } = trait[$internal];
  return kind !== 'relation' && kind !== 'identifier' && type !== 'tag' && !isOrderedTrait(trait);
}

export function compareTraitNames(a: Trait, b: Trait): number {
  return getTraitName(a).localeCompare(getTraitName(b));
}

export function matchesTraitFilter(trait: Trait, filter: string): boolean {
  return getTraitName(trait).toLowerCase().includes(filter.toLowerCase());
}
