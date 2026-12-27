import { $internal, type Entity, getEntityId, type Trait, type World } from '@koota/core';
import { devtoolsTraits } from '../tags/traits';
import { getEntityArchetype } from '../archetypes/archetypes';
import { readTraits } from '../traits/trait-info';

type WorldContext = World[typeof $internal];
type TraitInstance = NonNullable<WorldContext['traitInstances'][number]>;

/**
 * Which entities hold which traits, read straight from where koota records it.
 *
 * `world.query(trait)` would answer nearly the same question, but it skips the world entity, and
 * every query the devtools create stays registered in the world for good. The records are of two
 * kinds. A table trait is held by every entity in the archetypes that have it, and a sparse trait
 * is a bit in the entity's mask words.
 */

/** Visits the sparse traits an entity holds, walking each of its mask words bit by bit. */
function forEachSparse(ctx: WorldContext, entity: Entity, visit: (instance: TraitInstance) => void) {
  const id = getEntityId(entity);
  for (let generation = 0; generation < ctx.entityMasks.length; generation++) {
    let word = ctx.entityMasks[generation][id >>> 10][(id & 1023) << 2];
    while (word !== 0) {
      const bit = 31 - Math.clz32(word);
      word &= ~(1 << bit);
      const instance = ctx.traitsByBit[generation][bit];
      if (!devtoolsTraits.has(instance.trait)) visit(instance);
    }
  }
}

/**
 * Makes a function that counts the entities from start to end that have at least one of the traits
 * that are sparse.
 */
export function createSparseCounter(world: World, traits: Iterable<Trait> = world.traits) {
  // The bits to look for in each mask table. A world with no sparse traits has none.
  const bitsByMasks = new Map<Uint32Array[], number>();
  for (const trait of traits) {
    const { splits, masks, bitflag } = world[$internal].traitInstances[trait.id]!;
    if (splits || devtoolsTraits.has(trait)) continue;
    bitsByMasks.set(masks, (bitsByMasks.get(masks) ?? 0) | bitflag);
  }
  const tables = [...bitsByMasks.keys()];
  const bits = [...bitsByMasks.values()];

  return (entities: readonly Entity[], start: number, end: number): number => {
    let count = 0;
    for (let i = start; i < end; i++) {
      const id = getEntityId(entities[i]);
      for (let table = 0; table < tables.length; table++) {
        if ((tables[table][id >>> 10][(id & 1023) << 2] & bits[table]) === 0) continue;
        count++;
        break;
      }
    }
    return count;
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

/** The traits an entity holds in the order they were defined. None once it is destroyed. */
export function readEntityTraits(world: World, entity: Entity): Trait[] {
  if (!world.has(entity)) return [];
  const ctx = world[$internal];
  const traits: Trait[] = getEntityArchetype(world, entity).instances.map(({ trait }) => trait);
  forEachSparse(ctx, entity, (instance) => traits.push(instance.trait));
  return traits.sort((a, b) => a.id - b.id);
}

/** The entities that hold a trait. Unlike a query it also finds the world entity. */
export function readTraitEntities(world: World, trait: Trait): Entity[] {
  const instance = world[$internal].traitInstances[trait.id];
  if (instance === undefined) return [];

  const entities: Entity[] = [];
  for (const archetype of world[$internal].archetypes.nodes) {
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
  const { archetypes, entityMasks, traitsByBit } = world[$internal];
  const counts = new Map(readTraits(world).map((trait) => [trait, 0]));
  const add = ({ trait }: TraitInstance, amount: number) => {
    if (counts.has(trait)) counts.set(trait, counts.get(trait)! + amount);
  };

  for (const { instances, entities } of archetypes.nodes) {
    for (const instance of instances) add(instance, entities.length);
  }
  entityMasks.forEach((masks, generation) => {
    const byBit = new Uint32Array(32);
    for (const { entities } of archetypes.nodes) {
      for (const entity of entities) {
        const id = getEntityId(entity);
        let word = masks[id >>> 10][(id & 1023) << 2];
        while (word !== 0) {
          const bit = 31 - Math.clz32(word);
          word &= ~(1 << bit);
          byBit[bit]++;
        }
      }
    }
    byBit.forEach((amount, bit) => amount > 0 && add(traitsByBit[generation][bit], amount));
  });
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
