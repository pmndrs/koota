import { $internal, type ConfigurableTrait, type Entity, type Trait, type World } from '@koota/core';

/**
 * What can be changed on an entity of the app. Every edit goes through the world, so systems and
 * subscribers see it as any other change. The panel can be a refresh behind the app, so each allows
 * for an entity that is already gone.
 */

export function destroyEntity(world: World, entity: Entity) {
  if (world.has(entity)) world.destroy(entity);
}

export function addTrait(world: World, entity: Entity, trait: ConfigurableTrait) {
  if (world.has(entity)) world.add(entity, trait);
}

/** Removes a trait with everything it holds, such as each target of a relation. */
export function removeTrait(world: World, entity: Entity, trait: Trait) {
  if (!world.has(entity)) return;
  const { relation, identifier } = trait[$internal];
  if (relation !== null) world.remove(entity, relation('*'));
  else world.remove(entity, identifier ?? trait);
}

/** Keys that lead from the value of a trait to something in it. */
export type ValuePath = string[];

/** Writes one field somewhere in the value of a trait, in place. */
export function writeField(
  world: World,
  entity: Entity,
  trait: Trait,
  path: ValuePath,
  value: unknown
) {
  if (!world.has(entity)) return;
  const write = (current: unknown) => {
    let target = current as Record<string, unknown>;
    for (const key of path.slice(0, -1)) {
      target = target[key] as Record<string, unknown>;
      if (typeof target !== 'object' || target === null) return current;
    }
    target[path[path.length - 1]] = value;
    return current;
  };
  world.set(entity, trait, write as never);
}
