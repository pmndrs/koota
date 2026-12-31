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

/**
 * What a trait is to the reader. Plain traits go by the layout of their data, and one that gives
 * each entity a table goes by that.
 */
export type TraitType = StoreType | 'tbl' | 'rel' | 'id' | 'fsm';

/**
 * Whether the trait is the app's to edit. The panel's own tags are not, and neither is the tag koota
 * gives an entity that lost a trait, for a Removed query to find. Adding one by hand reports a loss
 * that never happened, and removing one hides a loss from the app.
 */
export function isAppTrait(trait: Trait): boolean {
  return !devtoolsTraits.has(trait) && trait[$internal].lossOf === undefined;
}

/** The traits the app uses in the world. */
export function readTraits(world: World): Trait[] {
  return [...world.traits].filter(isAppTrait);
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
  return ownsTable(trait) ? 'tbl' : type;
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
  // Koota made this one for a Removed query, so it goes by the trait that was removed.
  const removed = trait[$internal].lossOf;
  if (removed !== undefined) return `Removed${getTraitName(removed)}Tag`;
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

/** Whether an entity with the trait owns a table of its own, as declared by `trait([schema])`. */
export function ownsTable(trait: Trait): boolean {
  return typeof trait.schema === 'function' && 'row' in trait.schema;
}

/** The fields that a trait declares, which are those of a row when an entity owns a table. */
function getSchema(trait: Trait): Record<string, unknown> {
  if (ownsTable(trait)) return (trait.schema as unknown as { row: Record<string, unknown> }).row;
  return trait[$internal].type === 'soa' ? (trait.schema as Record<string, unknown>) : {};
}

export function getSchemaKeys(trait: Trait): string[] {
  return Object.keys(getSchema(trait));
}

/** What a field starts as, or the function that makes it. */
export function getFieldDefault(trait: Trait, key: string): unknown {
  const field = getSchema(trait)[key];
  // A typed field holds its default. Its class is not published, so the panel cannot ask for it.
  return (field as { value?: unknown } | null | undefined)?.value ?? field;
}

/** Whether a field always holds the same few values, such as a position. */
export function isTupleField(trait: Trait, key: string): boolean {
  const value = getFieldDefault(trait, key);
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
