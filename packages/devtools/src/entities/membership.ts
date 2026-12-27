import { $internal, type Entity, getEntityId, type Trait, type World } from '@koota/core';
import { devtoolsTraits } from '../tags/traits';
import { getEntityArchetype } from '../archetypes/archetypes';
import { readTraits } from '../traits/trait-info';

type WorldContext = World[typeof $internal];

/**
 * Which entities hold which traits, read straight from where koota records it.
 *
 * `world.query(trait)` would answer nearly the same question, but it skips the world entity, and
 * every query the devtools create stays registered in the world for good. The records are of two
 * kinds. A table trait is held by every entity in the archetypes that have it, and a sparse trait
 * is a bit in the entity's mask words.
 */

/** Adds up the bits of mask words. Each stands for a sparse trait that an entity has. */
function countBits(word: number, byBit: Uint32Array) {
  for (; word !== 0; word &= word - 1) byBit[31 - Math.clz32(word & -word)]++;
}

/** Counts how many entities have each sparse trait, going by the mask words that are visited. */
function countSparse(
  { entityMasks, traitsByBit }: WorldContext,
  visit: (masks: Uint32Array[], byBit: Uint32Array) => void
): Map<Trait, number> {
  const counts = new Map<Trait, number>();
  entityMasks.forEach((masks, generation) => {
    const traits = traitsByBit[generation];
    if (!traits?.some(({ splits }) => !splits)) return;
    const byBit = new Uint32Array(32);
    visit(masks, byBit);
    byBit.forEach((count, bit) => {
      if (count > 0 && !devtoolsTraits.has(traits[bit].trait)) counts.set(traits[bit].trait, count);
    });
  });
  return counts;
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

/** How many of the entities from start to end have each sparse trait that any of them has. */
export function readSparseCounts(
  world: World,
  entities: readonly Entity[],
  start = 0,
  end = entities.length
): Map<Trait, number> {
  return countSparse(world[$internal], (masks, byBit) => {
    for (let i = start; i < end; i++) {
      const id = getEntityId(entities[i]);
      countBits(masks[id >>> 10][(id & 1023) << 2], byBit);
    }
  });
}

/** The traits an entity holds in the order they were defined. None once it is destroyed. */
export function readEntityTraits(world: World, entity: Entity): Trait[] {
  if (!world.has(entity)) return [];
  const { entityMasks, traitsByBit } = world[$internal];
  const id = getEntityId(entity);
  const traits: Trait[] = getEntityArchetype(world, entity).instances.map(({ trait }) => trait);
  entityMasks.forEach((masks, generation) => {
    for (let word = masks[id >>> 10][(id & 1023) << 2]; word !== 0; word &= word - 1) {
      const { trait } = traitsByBit[generation][31 - Math.clz32(word & -word)];
      if (!devtoolsTraits.has(trait)) traits.push(trait);
    }
  });
  return traits.sort((a, b) => a.id - b.id);
}

/** The entities that hold a trait. Unlike a query it also finds the world entity. */
export function readTraitEntities(world: World, trait: Trait): Entity[] {
  const { traitInstances, archetypes } = world[$internal];
  const instance = traitInstances[trait.id];
  if (instance === undefined) return [];

  const { splits, inArchetype, masks, bitflag } = instance;
  const entities: Entity[] = [];
  for (const archetype of archetypes.nodes) {
    if (splits && !inArchetype[archetype.id]) continue;
    for (const entity of archetype.entities) {
      const id = getEntityId(entity);
      if (splits || (masks[id >>> 10][(id & 1023) << 2] & bitflag) !== 0) entities.push(entity);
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
  const counts = new Map(readTraits(world).map((trait) => [trait, 0]));
  for (const { instances, entities } of ctx.archetypes.nodes) {
    for (const { trait } of instances) {
      if (counts.has(trait)) counts.set(trait, counts.get(trait)! + entities.length);
    }
  }

  // The world owns whole pages of ids. The word of an id that is not in use is zero.
  const sparse = countSparse(ctx, (masks, byBit) => {
    for (const page of ctx.entityIndex.ownedPages) {
      const words = masks[page];
      for (let i = 0; i < words.length; i += 4) countBits(words[i], byBit);
    }
  });
  for (const [trait, count] of sparse) counts.set(trait, count);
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
