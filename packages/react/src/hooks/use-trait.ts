import {
  $internal,
  $relationPair,
  isOrderedTrait,
  type Entity,
  type ExtractSchema,
  type Identifier,
  type IdentifierKey,
  type OrderedTrait,
  type RelationPair,
  type Trait,
  type TraitRecord,
  type World,
} from '@koota/core';
import { getOrderedSnapshot } from '../utils/ordered-snapshot';
import { useEntityValue } from '../utils/use-entity-value';

export function readTrait(world: World, entity: Entity, trait: Trait | RelationPair) {
  return world.has(entity, trait) ? world.get(entity, trait) : undefined;
}

export function attachTrait<T extends Trait | RelationPair>(
  world: World,
  entity: Entity,
  trait: T,
  push: (value: TraitRecord<ExtractSchema<T>> | undefined) => void
) {
  const refresh = world.whenSettled(() => {
    push(world.has(entity) ? world.get(entity, trait) : undefined);
  });
  const onChange = world.onChange(entity, trait, refresh);
  const onRemove = world.onRemove(entity, trait, refresh);
  const schema = $relationPair in trait ? undefined : trait[$internal].schemaListeners;
  schema?.add(refresh);
  return () => {
    onChange();
    onRemove();
    schema?.delete(refresh);
  };
}

function readSnapshot(world: World, entity: Entity, trait: Trait | RelationPair) {
  return isOrderedTrait(trait)
    ? getOrderedSnapshot(world.get(entity, trait))
    : readTrait(world, entity, trait);
}

function attachSnapshot(
  world: World,
  entity: Entity,
  trait: Trait | RelationPair,
  push: (value: unknown) => void
) {
  if (!isOrderedTrait(trait)) return attachTrait(world, entity, trait, push);
  let previous = getOrderedSnapshot(world.get(entity, trait));
  return attachTrait(world, entity, trait, (view) => {
    const next = getOrderedSnapshot(view);
    if (next !== previous) {
      previous = next;
      push(next);
    }
  });
}

export function useTrait<K extends IdentifierKey>(
  target: Entity | World | undefined | null,
  identifier: Identifier<K>
): K | undefined;
export function useTrait<T extends Trait>(
  target: Entity | World | undefined | null,
  trait: T | RelationPair<T>
): (T extends OrderedTrait ? readonly Entity[] : TraitRecord<T>) | undefined;
export function useTrait(
  target: Entity | World | undefined | null,
  input: Trait | RelationPair | Identifier
) {
  // Core reads and observes an identifier as it does the trait behind it, whose value is the key.
  const trait = input as Trait | RelationPair;
  return useEntityValue(target, trait, readSnapshot, attachSnapshot, getTraitVersion);
}

function getTraitVersion(world: World, _entity: Entity, trait: Trait | RelationPair) {
  const sourceTrait = $relationPair in trait ? trait.relation[$internal].trait : trait;
  return world[$internal].traitInstances[sourceTrait.id];
}
