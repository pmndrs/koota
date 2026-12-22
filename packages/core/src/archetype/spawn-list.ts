import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { stepArchetype } from './graph';
import { createSpawnWriter } from './spawn-writer';
import type { ArchetypeGraph, SpawnList } from './types';

/**
 * A spawn is a list of traits and the values given to them. The traits alone decide the archetype,
 * so a world remembers where each list led and the next spawn that names the same traits goes
 * straight there, whatever values it gives.
 */

/** The trait a config names, bare or with a value. Pairs and identifiers name none. */
/* @inline @pure */ function namedTrait(config: ConfigurableTrait): Trait | undefined {
  return typeof config === 'function'
    ? (config as Trait)
    : Array.isArray(config)
      ? (config[0] as Trait)
      : undefined;
}

/**
 * Places an entity with the traits its configs name and returns the list that did it, or undefined
 * when they name anything but distinct plain traits. Spawns of one kind tend to come in runs, so
 * the list of the last spawn is tried first. Any other is found by a hash of its trait ids. A
 * list that names other traits declines before it reads a value.
 */
export function placeSpawnList(
  ctx: WorldContext,
  entity: Entity,
  configs: ConfigurableTrait[]
): SpawnList | undefined {
  const graph = ctx.archetypes;
  const eid = getEntityId(entity);
  const last = graph.lastSpawnList;
  if (last !== undefined && last.write(ctx, last.archetype, entity, eid, configs)) return last;
  let hash = configs.length;
  for (let i = 0; i < configs.length; i++) {
    const trait = namedTrait(configs[i]);
    if (trait === undefined) return undefined;
    hash = (Math.imul(hash, 31) + trait.id) | 0;
  }
  const slot = hash & (graph.spawnLists.length - 1);
  let list = graph.spawnLists[slot];
  if (list === undefined || !list.write(ctx, list.archetype, entity, eid, configs)) {
    list = createSpawnList(ctx, configs);
    if (list === undefined) return undefined;
    graph.spawnLists[slot] = list;
    list.write(ctx, list.archetype, entity, eid, configs);
  }
  return (graph.lastSpawnList = list);
}

/** Makes the list of configs that each name a trait, or none when one is not plain or repeats. */
function createSpawnList(ctx: WorldContext, configs: ConfigurableTrait[]): SpawnList | undefined {
  const traits = configs.map((config) => namedTrait(config)!);
  for (let i = 0; i < traits.length; i++) {
    if (traits[i][$internal].kind !== 'trait' || traits.indexOf(traits[i]) !== i) return undefined;
  }
  // Registering a trait can replace the instances of others, so they are collected after.
  for (const trait of traits) ensureTraitInstance(ctx, trait);
  const instances = traits.map((trait) => getTraitInstance(ctx.traitInstances, trait)!);
  const graph = ctx.archetypes;
  let archetype = graph.root;
  for (const instance of instances) {
    if (instance.splits) archetype = stepArchetype(graph, archetype, instance);
  }
  return { instances, archetype, write: createSpawnWriter(instances) };
}

/** Forgets every list, for when a trait changes where it is stored and lists lead elsewhere. */
export function clearSpawnLists(graph: ArchetypeGraph) {
  graph.spawnLists.fill(undefined);
  graph.lastSpawnList = undefined;
}
