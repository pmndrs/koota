import { createChanged, system, type Entity, type World } from 'koota';
import { ChildOf, TotalValue, Value } from '../traits.ts';

const Changed = createChanged();

function collectAncestorSum(entity: Entity) {
  let sum = 0;
  let current = entity.targetFor(ChildOf);
  while (current) {
    sum += current.get(Value)!.value;
    current = current.targetFor(ChildOf);
  }
  return sum;
}

function propagate(world: World, entity: Entity, ancestorSum: number) {
  const total = ancestorSum + entity.get(Value)!.value;

  if (entity.has(TotalValue)) {
    entity.set(TotalValue, { value: total });
  }

  for (const child of world.query(ChildOf(entity))) {
    propagate(world, child, total);
  }
}

export const propagateTotals = system((world) => {
  for (const entity of world.query(Changed(Value))) {
    propagate(world, entity, collectAncestorSum(entity));
  }
});
