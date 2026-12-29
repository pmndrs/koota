import {
  $internal,
  type ConfigurableTrait,
  type Entity,
  type IdentifierKey,
  type Machine,
  type Relation,
  type Trait,
  type World,
} from '@koota/core';

/**
 * What can be changed on an entity of the app. Every edit goes through the world, so systems and
 * subscribers see it as any other change. The panel can be behind the app, so each allows for an
 * entity or a trait that is already gone.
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

/** Takes one target off a relation, which leaves the entity with the last of them. */
export function removeTarget(world: World, entity: Entity, relation: Relation, target: Entity) {
  if (world.has(entity)) world.remove(entity, relation(target));
}

/** Points a relation at another entity in place of one of its targets. The pair keeps its data. */
export function replaceTarget(
  world: World,
  entity: Entity,
  relation: Relation,
  target: Entity,
  next: Entity
) {
  const pair = relation(target);
  if (!world.has(entity) || !world.has(entity, pair) || !world.has(next)) return;
  // Added first, so the entity has the relation all along.
  world.add(entity, relation(next, world.get(entity, pair) as never));
  world.remove(entity, pair);
}

/** Whether a key that is unique under each target belongs to another entity there. */
export function isKeyTakenUnder(
  world: World,
  entity: Entity,
  relation: Relation,
  target: Entity
): boolean {
  const { scopedIdentifiers = [] } = relation[$internal];
  if (scopedIdentifiers.length === 0 || !world.has(entity)) return false;
  return scopedIdentifiers.some((identifier) => {
    const key = identifier[$internal].exclusive && world.targetFor(entity, identifier);
    if (key === false || key === undefined) return false;
    const owner = world.lookup(target, identifier(key));
    return owner !== undefined && owner !== entity;
  });
}

/** Whether a trait is a state that the machine of the entity cannot go to from the one it is in. */
export function isOutOfReach(world: World, entity: Entity, trait: Trait): boolean {
  const { machine } = trait[$internal];
  if (!machine?.transitions || machine.trait === trait || !world.has(entity)) return false;
  const state = (machine.trait as unknown as Machine).current(world, entity);
  if (state === undefined || state === trait) return false;
  return !machine.transitions.get(state)?.has(trait);
}

/** Whether a key belongs to another entity where this one is looked up. */
export function isKeyTaken(world: World, entity: Entity, trait: Trait, key: IdentifierKey): boolean {
  const identifier = trait[$internal].identifier!;
  const { exclusive, scope } = identifier[$internal];
  if (!exclusive || !world.has(entity)) return false;
  const parent = scope && world.targetFor(entity, scope);
  const pair = identifier(key);
  const owner = parent === undefined ? world.lookup(pair) : world.lookup(parent, pair);
  return owner !== undefined && owner !== entity;
}

/** Gives an entity another key of an identifier it has, unless that is empty or taken. */
export function writeKey(world: World, entity: Entity, trait: Trait, key: IdentifierKey) {
  const identifier = trait[$internal].identifier!;
  if (key === '' || !world.has(entity) || world.targetFor(entity, identifier) === undefined) return;
  if (!isKeyTaken(world, entity, trait, key)) world.add(entity, identifier(key));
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
  if (!world.has(entity) || !world.has(entity, trait)) return;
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
