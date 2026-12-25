import {
  $internal,
  type Entity,
  IsExcluded,
  type Trait,
  unpackEntity,
  type World,
} from '@koota/core';
import { devtoolsTraits } from '../../traits';
import { getEntityArchetype } from './archetypes';

type WorldContext = World[typeof $internal];
type TraitInstance = NonNullable<WorldContext['traitInstances'][number]>;

/**
 * Which entities hold which traits, read straight from where koota records it.
 *
 * `world.query(trait)` would answer the same question, but every query the devtools create stays
 * registered in the world for good. The records are of two kinds. A table trait is held by every
 * entity in the archetypes that have it, and a sparse trait is a bit in the entity's mask words.
 */

/** Visits the sparse traits an entity holds, walking each of its mask words bit by bit. */
function forEachSparse(ctx: WorldContext, entity: Entity, visit: (instance: TraitInstance) => void) {
  const { entityId } = unpackEntity(entity);
  for (let generation = 0; generation < ctx.entityMasks.length; generation++) {
    let word = ctx.entityMasks[generation][entityId >>> 10][(entityId & 1023) << 2];
    while (word !== 0) {
      const bit = 31 - Math.clz32(word);
      word &= ~(1 << bit);
      const instance = ctx.traitsByBit[generation][bit];
      if (!devtoolsTraits.has(instance.trait)) visit(instance);
    }
  }
}

/** Makes a test for whether an entity has at least one sparse trait of the app. */
export function createSparseTest(world: World): (entity: Entity) => boolean {
  // The bits to look for in each mask table. A world with no sparse traits has none.
  const bitsByMasks = new Map<Uint32Array[], number>();
  for (const trait of world.traits) {
    const { splits, masks, bitflag } = world[$internal].traitInstances[trait.id]!;
    if (splits || devtoolsTraits.has(trait)) continue;
    bitsByMasks.set(masks, (bitsByMasks.get(masks) ?? 0) | bitflag);
  }

  return (entity) => {
    const { entityId } = unpackEntity(entity);
    for (const [masks, bits] of bitsByMasks) {
      if ((masks[entityId >>> 10][(entityId & 1023) << 2] & bits) !== 0) return true;
    }
    return false;
  };
}

/** The sparse traits of the entities, each with how many of them have it. The most common is first. */
export function readSparseCounts(world: World, entities: readonly Entity[]): [Trait, number][] {
  const counts = new Map<Trait, number>();
  for (const entity of entities) {
    forEachSparse(world[$internal], entity, ({ trait }) =>
      counts.set(trait, (counts.get(trait) ?? 0) + 1)
    );
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** The archetypes a query can match. The world entity and its like are excluded from all of them. */
function getArchetypes(world: World) {
  const { archetypes } = world[$internal];
  return archetypes.nodes.filter(({ instances }) => instances.every((i) => i.trait !== IsExcluded));
}

/** The traits an entity holds in the order they were defined. None once it is destroyed. */
export function readEntityTraits(world: World, entity: Entity): Trait[] {
  if (!world.has(entity)) return [];
  const ctx = world[$internal];
  const traits: Trait[] = getEntityArchetype(world, entity).instances.map(({ trait }) => trait);
  forEachSparse(ctx, entity, (instance) => traits.push(instance.trait));
  return traits.sort((a, b) => a.id - b.id);
}

/** The entities that hold a trait, the same ones a query for it would return. */
export function readTraitEntities(world: World, trait: Trait): Entity[] {
  const instance = world[$internal].traitInstances[trait.id];
  if (instance === undefined) return [];

  const entities: Entity[] = [];
  for (const archetype of getArchetypes(world)) {
    if (instance.splits) {
      if (!instance.inArchetype[archetype.id]) continue;
      for (const entity of archetype.entities) entities.push(entity);
    } else {
      for (const entity of archetype.entities) if (world.has(entity, trait)) entities.push(entity);
    }
  }
  return entities;
}

/**
 * How many entities hold each trait of the world. Whole archetypes are counted at once, so only
 * the sparse traits cost work per entity.
 */
export function readTraitCounts(world: World): Map<Trait, number> {
  const ctx = world[$internal];
  const counts = new Map<Trait, number>();
  for (const trait of world.traits) if (!devtoolsTraits.has(trait)) counts.set(trait, 0);

  const count = (instance: TraitInstance, amount: number) =>
    counts.set(instance.trait, counts.get(instance.trait)! + amount);

  for (const { instances, entities } of getArchetypes(world)) {
    for (const instance of instances) count(instance, entities.length);
    for (const entity of entities) forEachSparse(ctx, entity, (instance) => count(instance, 1));
  }
  return counts;
}

/**
 * `world.entities` copies the list of living entities, so its length is read from the index. A
 * destroyed world has none, though its index keeps the last count.
 */
export function readEntityCount(world: World): number {
  const { destroyed, entityIndex } = world[$internal];
  return destroyed ? 0 : entityIndex.aliveCount;
}
