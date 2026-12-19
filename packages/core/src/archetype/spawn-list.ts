import { $internal } from '../internal';
import { ensureTraitInstance, getTraitInstance } from '../trait/registry';
import type { ConfigurableTrait, Trait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { stepArchetype } from './graph';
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

/** A list matches configs that name its traits in the same order. */
export function matchesSpawnList(
  list: SpawnList | undefined,
  configs: ConfigurableTrait[]
): list is SpawnList {
  if (list === undefined) return false;
  const traits = list.traits;
  if (traits.length !== configs.length) return false;
  let valued = !list.direct;
  for (let i = 0; i < traits.length; i++) {
    const config = configs[i];
    if (traits[i] === config) continue;
    if (!Array.isArray(config) || config[0] !== traits[i]) return false;
    valued = true;
  }
  list.valued = valued;
  return true;
}

/**
 * Finds the list that configs name by a hash of its trait ids, or undefined when they name anything
 * but distinct plain traits. Spawns of one kind tend to come in runs, so the list the last spawn
 * matched is worth trying before this.
 */
export function lookUpSpawnList(
  ctx: WorldContext,
  configs: ConfigurableTrait[]
): SpawnList | undefined {
  const graph = ctx.archetypes;
  let hash = configs.length;
  for (let i = 0; i < configs.length; i++) {
    const trait = namedTrait(configs[i]);
    if (trait === undefined) return undefined;
    hash = (Math.imul(hash, 31) + trait.id) | 0;
  }
  const slot = hash & (graph.spawnLists.length - 1);
  const list = graph.spawnLists[slot];
  if (!matchesSpawnList(list, configs)) {
    return resolveSpawnList(ctx, configs, slot);
  }
  return (graph.lastSpawnList = list);
}

/** Checks configs that each name a trait and keeps their list in place of the one its slot held. */
function resolveSpawnList(
  ctx: WorldContext,
  configs: ConfigurableTrait[],
  slot: number
): SpawnList | undefined {
  for (let i = 0; i < configs.length; i++) {
    const trait = namedTrait(configs[i])!;
    if (trait[$internal].kind !== 'trait') return undefined;
    for (let j = 0; j < i; j++) if (namedTrait(configs[j]) === trait) return undefined;
    ensureTraitInstance(ctx, trait);
  }
  const graph = ctx.archetypes;
  const list = (graph.spawnLists[slot] ??= {
    traits: [],
    instances: [],
    direct: true,
    valued: false,
    archetype: graph.root,
  });
  list.archetype = graph.root;
  list.direct = true;
  for (let i = 0; i < configs.length; i++) {
    const trait = namedTrait(configs[i])!;
    const instance = getTraitInstance(ctx.traitInstances, trait)!;
    list.traits[i] = trait;
    list.instances[i] = instance;
    if (!instance.splits || !trait[$internal].direct) list.direct = false;
    if (instance.splits) list.archetype = stepArchetype(graph, list.archetype, instance);
  }
  while (list.traits.length > configs.length) {
    list.traits.pop();
    list.instances.pop();
  }
  matchesSpawnList(list, configs);
  return (graph.lastSpawnList = list);
}

/** Forgets every list, for when a trait changes where it is stored and lists lead elsewhere. */
export function clearSpawnLists(graph: ArchetypeGraph) {
  graph.spawnLists.fill(undefined);
  graph.lastSpawnList = undefined;
}
