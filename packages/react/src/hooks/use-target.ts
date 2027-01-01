import type { Entity, Relation, Trait, World } from '@koota/core';
import { useEntityValue } from '../utils/use-entity-value';

function readTarget(world: World, entity: Entity, relation: Relation<Trait>) {
  return world.targetFor(entity, relation);
}

function attachTarget(
  world: World,
  entity: Entity,
  relation: Relation<Trait>,
  push: (value: Entity | undefined) => void
) {
  const refresh = world.whenSettled(() => {
    push(world.has(entity) ? world.targetFor(entity, relation) : undefined);
  });
  const onChange = world.onChange(entity, relation, refresh);
  const onRemove = world.onRemove(entity, relation, refresh);
  return () => {
    onChange();
    onRemove();
  };
}

export function useTarget<T extends Trait>(
  target: Entity | World | undefined | null,
  relation: Relation<T>
): Entity | undefined {
  return useEntityValue(target, relation as Relation<Trait>, readTarget, attachTarget);
}
